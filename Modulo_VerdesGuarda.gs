/**
 * MÓDULO BRIGADA 1.0 — Modulo_VerdesGuarda.gs
 * Pinta de VERDE (só a cor; o número não muda) o dia do militar que está de serviço em outra escala da mesma família de 3º Sgt:
 *  - CMT GD QG AD/1 (bloco da aba Grad com a coluna ESCALA = "SGT DIA" ou "CMT GD"): "0" do militar -> verde na escala dele de origem
 *    (SGT DIA = arquivo do Sgt Dia; CMT GD = bloco "CMT GD" da aba Grad);
 *  - SGT DIA (arquivo externo, "0" amarelo) -> verde na escala CMT GD QG AD/1 (que reúne todos os 3º Sgt);
 *  - CMT GD (bloco da aba Grad, "0") -> verde na escala CMT GD QG AD/1.
 * O que o script pintou fica registrado (cor anterior); se o "0" some, a cor anterior volta. Cores postas à mão nunca são mexidas.
 * Roda no gatilho de 10 min dos externos e em "Atualizar prévia". Depende de Codigo.gs, Modulo_Previa.gs e Modulo_PreviaExt.gs.
 */

var VG_VERDE_ = '#00ff00', VG_VERMELHO_ = '#ff0000', VG_MSG_ = 'Escalado em dois serviço no mesmo dia.';

function nkVG_(s) { return semAcento_(String(s || '')).replace(/[^A-Z0-9]/g, ''); }

function sincronizarVerdesGuarda_() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) return { pulou: true, pintados: 0, restaurados: 0, avisos: ['outra execução em andamento; tente de novo em instantes'] };
  try { return sincVerdesGuarda_(); } finally { lock.releaseLock(); }
}

function sincVerdesGuarda_() {
  var fase = 'início';
  try {
    return sincVerdesGuarda2_(function (f) { fase = f; });
  } catch (e) {
    throw new Error('[' + fase + '] ' + e.message + ' | ' + String(e.stack || '').split('\n').slice(0, 4).join(' > '));
  }
}

function sincVerdesGuarda2_(marca) {
  var props = PropertiesService.getDocumentProperties(), estado = {}, avisos = [], desejo = {}, hoje = new Date(), escG = {}, escS = {}, dg = { qg: 0, cmt: 0, escQG: 0, sgt: 0, zQG: 0, zCmt: 0, zSgt: 0, semSgt: 0 };
  try { estado = JSON.parse(props.getProperty('VG_ESTADO') || '{}'); } catch (e) { estado = {}; }
  var meses = [[hoje.getFullYear(), hoje.getMonth()], [hoje.getFullYear() + (hoje.getMonth() === 11 ? 1 : 0), (hoje.getMonth() + 1) % 12]];
  var lerOk = true;

  meses.forEach(function (ma) {
    var ano = ma[0], mes = ma[1], shG = ss_().getSheetByName(CFG.MESES[mes] + ' ' + CFG.TIPO_GRAD);
    if (!shG) return;
    escG[shG.getSheetId()] = true;
    var A;
    marca('lendo ' + shG.getName());
    try { A = carregarAbaPrevia_({ abas: {} }, new Date(ano, mes, 1), CFG.TIPO_GRAD); if (!A) return; } /* lê a aba com as anotações e a lista de nomes, que zerosValidos_ exige */ catch (e) { avisos.push(shG.getName() + ': ' + e.message); lerOk = false; return; }
    var Bqg = null, Bcmt = null;
    A.blocos.forEach(function (B) {
      var t = semAcento_(B.titulo).replace(/\s+/g, ' ').trim();
      if (t.indexOf('CMT GD QG') === 0) { if (!Bqg) Bqg = B; } else if (t === 'CMT GD') { if (!Bcmt) Bcmt = B; }
    });
    if (!Bqg && !Bcmt) { avisos.push(shG.getName() + ': não achei os blocos "CMT GD QG AD/1" e "CMT GD".'); return; }
    dg.qg += Bqg ? Bqg.rows.length : 0; dg.cmt += Bcmt ? Bcmt.rows.length : 0;
    marca('blocos de ' + shG.getName());
    var escQG = {}, linCmt = {}, linQG = {};
    if (Bqg) {
      /* a coluna ESCALA é a coluna A real da aba; A.vals já começa depois dela (colunas extras como DISP ficam à esquerda do layout padrão), então lê direto da aba */
      var colA = desembrulhar_(shG).getRange(1, 1, A.vals.length, 1).getValues();
      Bqg.rows.forEach(function (R) {
        var t = semAcento_(String(colA[R.r][0] || '')).replace(/\s+/g, ' ').trim();
        if (t === 'SGT DIA' || t === 'CMT GD') escQG[nkVG_(R.nome)] = t;
      });
    }
    dg.escQG += Object.keys(escQG).length;
    if (Bcmt) Bcmt.rows.forEach(function (R) { linCmt[nkVG_(R.nome)] = R; });
    if (Bqg) Bqg.rows.forEach(function (R) { linQG[nkVG_(R.nome)] = R; });

    function limpa(z) { return nkVG_(String(z.nome).replace(/\s*\*\s*$/, '')); }
    function marcaGrad(R, dia) {
      var c = colDia_(dia);
      var v = num_(A.vals[R.r][c]), bgc = String(A.bgs[R.r][c]).toLowerCase();
      if (v === 0 && bgc === VG_VERDE_) return; /* "0" verde = já marcado em outra escala */
      /* "0" de serviço no mesmo dia: escalado em dois serviços -> vermelho com anotação */
      desejo['G|' + shG.getSheetId() + '|' + (R.r + 1) + '|' + (c + 1)] = { tipo: 'G', sh: shG, r: R.r + 1, c: c + 1, cor: v === 0 ? 'r' : 'v' };
    }

    for (var d = 1; d <= A.nDias; d++) {
      marca('dia ' + d + ' de ' + shG.getName());
      var S = null, sgtPor = {}, sgtZeros = [];
      try { S = lerSgt_(new Date(ano, mes, d)); } catch (e) { S = null; }
      function marcaSgt(p) {
        var cs = S.loc.col, v = S.D.vals[p.r][cs];
        var dois = (v === 0 || v === '0');
        if (dois && String(S.D.bgs[p.r][cs]).toLowerCase() === VG_VERDE_) return;
        desejo['S|' + S.loc.sh.getSheetId() + '|' + (p.r + 1) + '|' + (cs + 1)] = { tipo: 'S', sh: S.loc.sh, r: p.r + 1, c: cs + 1, cor: dois ? 'r' : 'v' };
      }
      if (S) { escS[S.loc.sh.getSheetId()] = true; dg.sgt = Math.max(dg.sgt, S.pessoas.length); } else dg.semSgt++;
      if (S) S.pessoas.forEach(function (p) {
        sgtPor[nkVG_(p.nome)] = p;
        var v = S.D.vals[p.r][S.loc.col];
        if ((v === 0 || v === '0') && String(S.D.bgs[p.r][S.loc.col]).toLowerCase() === '#ffff00') sgtZeros.push(p); /* 0 amarelo = de serviço no Sgt Dia */
      });
      dg.zSgt += sgtZeros.length;
      /* 1) serviço no QG: pinta a escala de origem do militar */
      if (Bqg) zerosValidos_(A, Bqg, d).forEach(function (z) {
        dg.zQG++;
        var k = limpa(z), esc = escQG[k];
        if (esc === 'SGT DIA' && S && sgtPor[k]) marcaSgt(sgtPor[k]);
        else if (esc === 'CMT GD' && linCmt[k]) marcaGrad(linCmt[k], d);
      });
      /* 2) serviço de Sgt Dia: o dia dele fica verde na escala CMT GD QG AD/1 (que reúne todos os 3º Sgt) */
      sgtZeros.forEach(function (p) { var R = linQG[nkVG_(p.nome)]; if (R) marcaGrad(R, d); });
      /* 3) serviço de CMT GD (bloco "CMT GD"): idem, verde na CMT GD QG AD/1 */
      if (Bcmt) zerosValidos_(A, Bcmt, d).forEach(function (z) { dg.zCmt++; var R = linQG[limpa(z)]; if (R) marcaGrad(R, d); });
    }
  });

  marca('aplicando cores');
  var feitos = 0, voltou = 0, novo = {}, extOk = true;
  function celula(tipo, sh, r, c) { return (tipo === 'G' ? envolverAba_(sh) : sh).getRange(r, c); }
  function corDe(c) { return c === 'r' ? VG_VERMELHO_ : VG_VERDE_; }
  function norm(e) { return typeof e === 'string' ? { b: e, c: 'v' } : e; }
  /* 1) o que foi pintado antes e já não é mais devido: volta a cor (e a anotação) anterior, se a célula ainda está como pintamos */
  Object.keys(estado).forEach(function (k) {
    var e = norm(estado[k]), p = k.split('|'), tipo = p[0], sh = null;
    if (desejo[k] || !lerOk || (tipo === 'G' ? !escG[p[1]] : !escS[p[1]])) { novo[k] = e; return; } /* ainda devido, ou aba fora da janela lida agora: mantém */
    try {
      if (tipo === 'G') sh = ss_().getSheets().filter(function (x) { return String(x.getSheetId()) === p[1]; })[0];
      else if (extOk) sh = abrirExt_(EXT.SGT).getSheets().filter(function (x) { return String(x.getSheetId()) === p[1]; })[0];
      if (!sh) { if (tipo === 'S' && !extOk) novo[k] = e; return; }
      var cel = celula(tipo, sh, Number(p[2]), Number(p[3]));
      if (String(cel.getBackground()).toLowerCase() === corDe(e.c)) {
        cel.setBackground(e.b || null);
        if (e.c === 'r') cel.setNote(e.n || '');
        voltou++;
      }
    } catch (er) { avisos.push('Não voltei a cor de ' + k + ': ' + er.message); if (tipo === 'S') extOk = false; novo[k] = e; }
  });
  /* 2) o que deve ficar verde (serviço em outra escala) ou vermelho (dois serviços no mesmo dia) */
  Object.keys(desejo).forEach(function (k) {
    var x = desejo[k];
    if (x.tipo === 'S' && !extOk) { if (estado[k]) novo[k] = norm(estado[k]); return; }
    try {
      var cel = celula(x.tipo, x.sh, x.r, x.c), bg = String(cel.getBackground()).toLowerCase(), alvo = corDe(x.cor), st = estado[k] ? norm(estado[k]) : null;
      if (st) {
        if (st.c !== x.cor) { /* mudou de verde para vermelho (ou o contrário) */
          if (x.cor === 'r') st.n = cel.getNote(); else cel.setNote(st.n || '');
          st.c = x.cor; bg = '';
        }
        if (bg !== alvo) { cel.setBackground(alvo); if (x.cor === 'r') cel.setNote(VG_MSG_); feitos++; }
        novo[k] = st;
        return;
      }
      if (bg === alvo) return; /* já está assim (posto à mão): não é nosso */
      var reg = { b: bg, c: x.cor };
      if (x.cor === 'r') { reg.n = cel.getNote(); cel.setNote(VG_MSG_); }
      cel.setBackground(alvo);
      novo[k] = reg;
      feitos++;
    } catch (er) { avisos.push((x.tipo === 'S' ? 'Sgt Dia (sem permissão de edição?): ' : '') + er.message); if (x.tipo === 'S') extOk = false; }
  });
  var ch = Object.keys(novo);
  if (ch.length > 200) ch.slice(0, ch.length - 200).forEach(function (k) { delete novo[k]; }); /* limite da propriedade */
  props.setProperty('VG_ESTADO', JSON.stringify(novo));
  if (!feitos && !Object.keys(desejo).length) avisos.push('Nada a pintar. Lido: QG ' + dg.qg + ' militares (' + dg.escQG + ' com ESCALA), CMT GD ' + dg.cmt + ', Sgt Dia ' + dg.sgt + ' (dias sem Sgt Dia: ' + dg.semSgt + '); zeros: QG ' + dg.zQG + ', CMT GD ' + dg.zCmt + ', Sgt Dia amarelos ' + dg.zSgt + '.');
  var ef = 0;
  try { marca('efetivo dos blocos'); ef = efetivoBlocos_(avisos); } catch (er) { avisos.push('Efetivo dos blocos: ' + er.message); }
  return { pintados: feitos, restaurados: voltou, avisos: avisos, alvos: Object.keys(desejo).length, efetivo: ef };
}

/** menu: roda a sincronização na hora e mostra o resultado (inclusive o que impediu de pintar) */
function mnuSincronizarVerdes() {
  var ui = SpreadsheetApp.getUi();
  try {
    var r = sincVerdesGuarda_();
    ui.alert('Cores da guarda (CMT GD QG / CMT GD / Sgt Dia)',
      r.pintados + ' célula(s) pintada(s), ' + r.restaurados + ' restaurada(s); linhas de efetivo atualizadas: ' + (r.efetivo || 0) + '.' + (r.avisos.length ? '\n\nAvisos:\n- ' + r.avisos.join('\n- ') : ''), ui.ButtonSet.OK);
  } catch (e) { ui.alert('Cores da guarda', 'ERRO: ' + e.message, ui.ButtonSet.OK); }
}
