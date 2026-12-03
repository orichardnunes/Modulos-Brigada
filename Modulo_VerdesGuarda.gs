/**
 * MÓDULO BRIGADA 1.0 — Modulo_VerdesGuarda.gs
 * Pinta de VERDE (só a cor; o número não muda) o dia do militar que está de serviço em outra escala da mesma família de 3º Sgt:
 *  - CMT GD QG AD/1 (bloco da aba Grad com a coluna ESCALA = "SGT DIA" ou "CMT GD"): "0" do militar -> verde na escala dele de origem
 *    (SGT DIA = arquivo do Sgt Dia; CMT GD = bloco "CMT GD" da aba Grad);
 *  - SGT DIA (arquivo externo, "0" amarelo) -> verde no bloco "CMT GD" da aba Grad;
 *  - CMT GD (bloco da aba Grad, "0") -> verde no arquivo do Sgt Dia.
 * O que o script pintou fica registrado (cor anterior); se o "0" some, a cor anterior volta. Cores postas à mão nunca são mexidas.
 * Roda no gatilho de 10 min dos externos e em "Atualizar prévia". Depende de Codigo.gs, Modulo_Previa.gs e Modulo_PreviaExt.gs.
 */

var VG_VERDE_ = '#00ff00';

function nkVG_(s) { return semAcento_(String(s || '')).replace(/[^A-Z0-9]/g, ''); }

function sincronizarVerdesGuarda_() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) return { pulou: true, avisos: [] };
  try { return sincVerdesGuarda_(); } finally { lock.releaseLock(); }
}

function sincVerdesGuarda_() {
  var props = PropertiesService.getDocumentProperties(), estado = {}, avisos = [], desejo = {}, hoje = new Date(), escG = {}, escS = {};
  try { estado = JSON.parse(props.getProperty('VG_ESTADO') || '{}'); } catch (e) { estado = {}; }
  var meses = [[hoje.getFullYear(), hoje.getMonth()], [hoje.getFullYear() + (hoje.getMonth() === 11 ? 1 : 0), (hoje.getMonth() + 1) % 12]];
  var lerOk = true;

  meses.forEach(function (ma) {
    var ano = ma[0], mes = ma[1], shG = ss_().getSheetByName(CFG.MESES[mes] + ' ' + CFG.TIPO_GRAD);
    if (!shG) return;
    escG[shG.getSheetId()] = true;
    var A;
    try { A = lerAba_(shG, mes, ano); } catch (e) { avisos.push(shG.getName() + ': ' + e.message); lerOk = false; return; }
    var Bqg = null, Bcmt = null;
    A.blocos.forEach(function (B) {
      var t = semAcento_(B.titulo).replace(/\s+/g, ' ').trim();
      if (t.indexOf('CMT GD QG') === 0) { if (!Bqg) Bqg = B; } else if (t === 'CMT GD') { if (!Bcmt) Bcmt = B; }
    });
    if (!Bqg && !Bcmt) return;
    var escQG = {}, linCmt = {};
    if (Bqg) Bqg.rows.forEach(function (R) {
      for (var j = 0; j < 4; j++) {
        var t = semAcento_(String(A.vals[R.r][j] || '')).replace(/\s+/g, ' ').trim();
        if (t === 'SGT DIA' || t === 'CMT GD') { escQG[nkVG_(R.nome)] = t; break; }
      }
    });
    if (Bcmt) Bcmt.rows.forEach(function (R) { linCmt[nkVG_(R.nome)] = R; });

    function limpa(z) { return nkVG_(String(z.nome).replace(/\s*\*\s*$/, '')); }
    function marcaGrad(R, dia) {
      var c = colDia_(dia);
      if (num_(A.vals[R.r][c]) === 0) return; /* já tem serviço nesse dia: não esconde com a cor */
      desejo['G|' + shG.getSheetId() + '|' + (R.r + 1) + '|' + (c + 1)] = { tipo: 'G', sh: shG, r: R.r + 1, c: c + 1 };
    }

    for (var d = 1; d <= A.nDias; d++) {
      var S = null, sgtPor = {}, sgtZeros = [];
      try { S = lerSgt_(new Date(ano, mes, d)); } catch (e) { S = null; }
      function marcaSgt(p) {
        var cs = S.loc.col, v = S.D.vals[p.r][cs];
        if (v === 0 || v === '0') return;
        desejo['S|' + S.loc.sh.getSheetId() + '|' + (p.r + 1) + '|' + (cs + 1)] = { tipo: 'S', sh: S.loc.sh, r: p.r + 1, c: cs + 1 };
      }
      if (S) escS[S.loc.sh.getSheetId()] = true;
      if (S) S.pessoas.forEach(function (p) {
        sgtPor[nkVG_(p.nome)] = p;
        var v = S.D.vals[p.r][S.loc.col];
        if ((v === 0 || v === '0') && String(S.D.bgs[p.r][S.loc.col]).toLowerCase() === '#ffff00') sgtZeros.push(p); /* 0 amarelo = de serviço no Sgt Dia */
      });
      /* 1) serviço no QG: pinta a escala de origem do militar */
      if (Bqg) zerosValidos_(A, Bqg, d).forEach(function (z) {
        var k = limpa(z), esc = escQG[k];
        if (esc === 'SGT DIA' && S && sgtPor[k]) marcaSgt(sgtPor[k]);
        else if (esc === 'CMT GD' && linCmt[k]) marcaGrad(linCmt[k], d);
      });
      /* 2) serviço de Sgt Dia: pinta o CMT GD da Grad */
      sgtZeros.forEach(function (p) { var R = linCmt[nkVG_(p.nome)]; if (R) marcaGrad(R, d); });
      /* 3) serviço de CMT GD: pinta o Sgt Dia */
      if (Bcmt && S) zerosValidos_(A, Bcmt, d).forEach(function (z) { var p = sgtPor[limpa(z)]; if (p) marcaSgt(p); });
    }
  });

  var feitos = 0, voltou = 0, novo = {}, extOk = true;
  function celula(tipo, sh, r, c) { return (tipo === 'G' ? envolverAba_(sh) : sh).getRange(r, c); }
  /* 1) o que foi pintado antes e já não é mais devido: volta a cor anterior (só se a célula ainda está verde) */
  Object.keys(estado).forEach(function (k) {
    var p = k.split('|'), tipo = p[0], sh = null;
    if (desejo[k] || !lerOk || (tipo === 'G' ? !escG[p[1]] : !escS[p[1]])) { novo[k] = estado[k]; return; } /* ainda devido, ou aba fora da janela lida agora: mantém */
    try {
      if (tipo === 'G') sh = ss_().getSheets().filter(function (x) { return String(x.getSheetId()) === p[1]; })[0];
      else if (extOk) sh = abrirExt_(EXT.SGT).getSheets().filter(function (x) { return String(x.getSheetId()) === p[1]; })[0];
      if (!sh) { if (tipo === 'S' && !extOk) novo[k] = estado[k]; return; }
      var rr = Number(p[2]), cc = Number(p[3]), cel = celula(tipo, sh, rr, cc);
      if (String(cel.getBackground()).toLowerCase() === VG_VERDE_) { cel.setBackground(estado[k] || null); voltou++; }
    } catch (e) { avisos.push('Não voltei a cor de ' + k + ': ' + e.message); if (tipo === 'S') extOk = false; novo[k] = estado[k]; }
  });
  /* 2) o que deve ficar verde */
  Object.keys(desejo).forEach(function (k) {
    if (novo[k] !== undefined) return; /* já pintado por nós */
    var x = desejo[k];
    if (x.tipo === 'S' && !extOk) return;
    try {
      var cel = celula(x.tipo, x.sh, x.r, x.c), bg = String(cel.getBackground()).toLowerCase();
      if (bg === VG_VERDE_) return; /* já verde (posto à mão): não é nosso */
      novo[k] = bg;
      cel.setBackground(VG_VERDE_);
      feitos++;
    } catch (e) { avisos.push((x.tipo === 'S' ? 'Sgt Dia (sem permissão de edição?): ' : '') + e.message); if (x.tipo === 'S') extOk = false; delete novo[k]; }
  });
  var ch = Object.keys(novo);
  if (ch.length > 260) ch.slice(0, ch.length - 260).forEach(function (k) { delete novo[k]; }); /* limite da propriedade */
  props.setProperty('VG_ESTADO', JSON.stringify(novo));
  return { pintados: feitos, restaurados: voltou, avisos: avisos };
}
