/**
 * MÓDULO BRIGADA 1.0 — Modulo_Previa.gs
 * Prévia semanal (quarta a terça) lendo as escalas da própria planilha, SEM abas de cache:
 *  - nomes vêm de fórmulas (INDIRECT) direto das abas "<Mês> Grad" / "<Mês> Cndt e Praia" (tempo real);
 *  - o que fórmula não enxerga (cores e anotações das células) vem de duas funções personalizadas,
 *    PREVIA_CAL e PREVIA_TROCAS, cujo resultado fica em colunas ocultas da própria aba da prévia
 *    (recalculam a cada minuto: Arquivo > Configurações > Cálculo > "Ao alterar e a cada minuto").
 * Escalas de arquivos externos (Of Dia, Sgt Dia, Manobreiro, Atendimento) ainda usam as abas *_CACHE (próxima etapa).
 * Depende de Codigo.gs, Modulo_Escala.gs e Modulo_Auditagem.gs.
 */

/* colunas ocultas da prévia (A1): tabela por dia em L:AE e trocas em AG:AJ */
var PREVIA_LOC = {
  CAL: { B: 'M', C: 'N', D: 'O', E: 'P', F: 'R', G: 'S', H: 'S' },
  ESC: { B: 'T', C: 'U', D: 'V', E: 'W', F: 'X', G: 'Y', H: 'Z', I: 'AA', J: 'AB', K: 'AC', L: 'AD', M: 'AE' },
  TRC: { A: 'AG', B: 'AH', C: 'AI' }
};
/* supervisor de praia ao Imbuhy: linha-resumo do topo da aba Grad (vinda da Guarnição) e linha própria na prévia, acima de PERMANÊNCIA PNR BRB */
var IMBUHY_CHAVE_ = 'SUPERVISOR DE PRAIA AO IMBUHY', IMBUHY_ROTULO_ = 'SUPERVISOR DE PRAIA AO IMBUHY', IMBUHY_ROTULO_ANTIGO_ = 'SUPERVISOR DE PRAIA IMBUHY', PREVIA_IMB_ = [], PREVIA_ALT_ = [], PREVIA_VERDE_ = [], PREVIA_DES_ = [];
var PREVIA_COR = { PORTAO12: '#a4c2f4', PORTAO24: '#1c4587', CAB_NORMAL: '#cccccc', CAB_VERMELHO: '#cc0000' };

/* ============================================================ FUNÇÕES PERSONALIZADAS */
function serialData_(d) { return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000); }

function achatar_(v) {
  var out = [];
  (Array.isArray(v) ? v : [[v]]).forEach(function (r) { (Array.isArray(r) ? r : [r]).forEach(function (x) { out.push(x); }); });
  return out;
}

function carregarAbaPrevia_(ctx, d, tipo) {
  var nome = CFG.MESES[d.getMonth()] + ' ' + tipo;
  if (!(nome in ctx.abas)) {
    var sh = ss_().getSheetByName(nome);
    ctx.abas[nome] = sh ? lerAba_(sh, d.getMonth(), d.getFullYear()) : null;
    if (ctx.abas[nome]) {
      ctx.abas[nome].notas = sh.getRange(1, 1, ctx.abas[nome].vals.length, ctx.abas[nome].vals[0].length).getNotes();
      ctx.abas[nome].chaves = [];
      ctx.abas[nome].blocos.forEach(function (B) { B.rows.forEach(function (R) { ctx.abas[nome].chaves.push({ key: R.key, nome: R.nome, sub: R.sub }); }); });
    }
  }
  return ctx.abas[nome];
}

/** o substituto pode ser de qualquer escala do mês (Grad ou Cndt e Praia): une os nomes das duas abas */
function unirChaves_(ctx, d) {
  var abas = [carregarAbaPrevia_(ctx, d, CFG.TIPO_GRAD), carregarAbaPrevia_(ctx, d, CFG.TIPO_CNDT)].filter(function (x) { return x; }), vistos = {}, todas = [];
  abas.forEach(function (A) { (A.chavesPropr || A.chaves).forEach(function (c) { if (!vistos[c.key]) { vistos[c.key] = true; todas.push(c); } }); });
  abas.forEach(function (A) { if (!A.chavesPropr) A.chavesPropr = A.chaves; A.chaves = todas; });
}

function flagResumo_(A, igual, dia, prefixoBloco) {
  if (!A) return false;
  var achou = false;
  A.resumo.forEach(function (S) {
    var lab = baseResumo_(S.label);
    if (lab === igual && !achou) achou = String(A.bgs[S.r][colDia_(dia)]).toLowerCase() === CFG.COR.LARANJA;
  });
  if (achou || !prefixoBloco) return achou;
  /* alternativa: o cabeçalho do próprio bloco QG AD/1 (dias laranja = serviço do 21º GAC) */
  A.blocos.forEach(function (B) {
    if (!achou && B.kind === 'qg' && semAcento_(B.titulo).indexOf(prefixoBloco) === 0) achou = String(A.bgs[B.hdr][colDia_(dia)]).toLowerCase() === CFG.COR.LARANJA;
  });
  return achou;
}

/** nome do militar de serviço, já trocado pelo que a nota da célula informa (marcado com " *") */
function nomeComTroca_(A, R, c) {
  var nota = A.notas[R.r][c];
  if (nota && String(nota).trim()) {
    var t = resolverNomeNota_(nota, A.chaves, true);
    if (t && t.key !== R.key) return t.nome.replace(/\s+/g, ' ').trim() + ' *';
  }
  return R.nome.replace(/\s+/g, ' ').trim();
}

function zerosValidos_(A, B, dia, filtroCor) { /* [{R, nome, bg}] na ordem do bloco */
  var out = [], c = colDia_(dia);
  B.rows.forEach(function (R) {
    if (num_(A.vals[R.r][c]) !== 0) return;
    if (ehAfastLegenda_(A, R.r, c)) return;
    var bg = String(A.bgs[R.r][c]).toLowerCase();
    if (bg === A.leg.outra.bg) return;
    if (filtroCor && !filtroCor(bg)) return;
    out.push({ R: R, bg: bg, nome: nomeComTroca_(A, R, c) });
  });
  return out;
}

/**
 * Tabela por dia: [data, CMT GD(laranja), CB GD, GD, MOT POMN, OF DIA, vermelho Grad, vermelho Cndt,
 * portão 12h x2, portão 24h x3, controle x3, CB DIA x4]. Cores e anotações lidas das abas do mês.
 * @param {Range} datas intervalo com as datas da prévia (ex.: C2:I2)
 * @param {any} tick use NOW() para recalcular a cada minuto
 * @return {Array} tabela
 * @customfunction
 */
function PREVIA_CAL(datas, tick) {
  var ctx = { abas: {} }, linhas = [];
  PREVIA_IMB_ = [];
  PREVIA_ALT_ = [];
  PREVIA_VERDE_ = [];
  PREVIA_DES_ = [];
  achatar_(datas).forEach(function (d) {
    if (!(d instanceof Date)) return;
    var dia = d.getDate(), G = carregarAbaPrevia_(ctx, d, CFG.TIPO_GRAD), C = carregarAbaPrevia_(ctx, d, CFG.TIPO_CNDT);
    unirChaves_(ctx, d);
    var vermG = G && G.topo != null ? String(G.bgs[G.topo + 1][colDia_(dia)]).toLowerCase() === CFG.COR.VERMELHO : ehVermelhoData_(d);
    var vermC = C && C.blocos.length ? vermelho_(C, C.blocos[0], dia) : vermG;
    var linha = [serialData_(d), flagResumo_(G, 'CMT GD', dia, 'CMT GD'), flagResumo_(G, 'CB GD', dia, 'CB GD'), flagResumo_(G, 'GD', dia, 'SD GD'),
      flagResumo_(G, 'MOTORISTA A POMN', dia, 'MOTORISTA'), flagResumo_(G, 'OF DIA', dia, 'OF DIA'), vermG, vermC];
    /* supervisor de praia ao Imbuhy: laranja na linha-resumo (Guarnição) = serviço do 21º GAC; o nome vem do bloco da aba Cndt e Praia (com troca “*”); sem militar = PENDENTE; fora do serviço = X */
    var imbFlag = flagResumo_(G, IMBUHY_CHAVE_, dia, null), imbNomes = [];
    if (C) C.blocos.forEach(function (B) {
      if (!/IMB[UH]/.test(semAcento_(B.titulo))) return;
      zerosValidos_(C, B, dia).forEach(function (z) { imbNomes.push(z.nome); });
      if (B.gac && B.gac[dia]) imbFlag = true;
    });
    PREVIA_IMB_.push([serialData_(d), imbFlag || imbNomes.length > 0, imbNomes.length ? imbNomes.join(' / ') : (imbFlag ? 'PENDENTE' : 'X')]);
    var altIni = PREVIA_ALT_.length;
    if (G) { var ds = desarmadoDia_(ctx, d, G); PREVIA_DES_.push([serialData_(d), ds.req].concat(ds.nomes.slice(0, 4), ['', '', '', ''].slice(0, Math.max(0, 4 - ds.nomes.length)))); }
    alternativasDia_(ctx, d);
    var p12 = [], p24 = [], ctrl = [], cb = [], vagasCb = '', temPomn = false;
    if (G) {
      G.blocos.forEach(function (B) {
        var t = semAcento_(B.titulo);
        if (t.indexOf('POMN') === 0) {
          temPomn = true;
          var resto = [];
          zerosValidos_(G, B, dia).forEach(function (z) {
            if (vermG) ctrl.push(z.nome);
            else if (z.bg === PREVIA_COR.PORTAO12) p12.push(z.nome);
            else if (z.bg === PREVIA_COR.PORTAO24) p24.push(z.nome);
            else resto.push(z.nome); /* sem cor de portão: os 2 primeiros são 12h e os demais 24h */
          });
          resto.forEach(function (nm) { if (p12.length < 2) p12.push(nm); else p24.push(nm); });
        } else if (t === 'CB DIA') {
          zerosValidos_(G, B, dia).forEach(function (z) { cb.push(z.nome); });
          try { var vdCb = vagasDiaBloco_(G, B); if (vdCb[dia] != null) vagasCb = vdCb[dia]; } catch (e) { vagasCb = ''; }
        }
      });
    }
    if (G && !temPomn) { p12 = ['X', 'X']; p24 = ['X', 'X', 'X']; ctrl = ['X', 'X', 'X']; } /* o mês não tem a escala de PoMN (portões e controle de acesso): X, e não PENDENTE */
    /* CB DIA: vaga sem militar na grade é ocupada por quem está marcado (0 verde + anotação "Cb Dia") nesse dia: "NOME (Ref)" */
    var nvg = vagasCb !== '' && !isNaN(Number(vagasCb)) ? Number(vagasCb) : CFG.CB_DIA_PADRAO;
    PREVIA_ALT_.slice(altIni).forEach(function (a) {
      if (cb.length >= nvg || !/^CB DIA/.test(a[1])) return;
      var puro = a[2].replace(/ \(Ref\)$/, '');
      if (cb.indexOf(puro) < 0 && cb.indexOf(a[2]) < 0) cb.push(a[2]);
    });
    if (vagasCb === '' && cb.length) vagasCb = cb.length; /* título sem nº de vagas: vale a quantidade de militares do dia (2 = 1ª e última posição) */
    function pega(l, n) { var o = []; for (var i = 0; i < n; i++) o.push(l[i] || ''); return o; }
    linhas.push(linha.concat(pega(p12, 2), pega(p24, 3), pega(ctrl, 3), pega(cb, 4), [vagasCb]));
  });
  return linhas.length ? linhas : [['']];
}


/**
 * Militares marcados com "0" VERDE (serviço em outra escala) cuja anotação informa a escala onde estão de serviço no dia (ex.: "Sd Gd QG AD/1", "Cb Dia").
 * Servem para completar essa escala na prévia quando faltar gente (PENDENTE). Guarda em PREVIA_ALT_: [data, escala da anotação (sem acento, maiúscula), "NOME (Ref)"].
 */
function chaveEscalaNota_(t) { return semAcento_(String(t || '')).replace(/\*/g, ' ').replace(/\s+/g, ' ').trim(); }

/** anotação do "0" verde: "ESCALA" ou "ESCALA - NOME" (o militar passou o serviço dessa escala a outro, que é quem a prévia mostra). Devolve {chave, quem}; quem = '' se não houver nome */
function dividirNotaOutraEscala_(nota) {
  var t = String(nota || '').replace(/\s+/g, ' ').trim(), m = /^(.*?)\s+[-\u2013\u2014]\s+(.+)$/.exec(t);
  return m ? { chave: chaveEscalaNota_(m[1]), quem: m[2].trim() } : { chave: chaveEscalaNota_(t), quem: '' };
}

function alternativasDia_(ctx, d) {
  var dia = d.getDate(), c = colDia_(dia), vistos = {};
  [CFG.TIPO_GRAD, CFG.TIPO_CNDT].forEach(function (tipo) {
    var A = carregarAbaPrevia_(ctx, d, tipo);
    if (!A) return;
    A.blocos.forEach(function (B) {
      B.rows.forEach(function (R) {
        if (num_(A.vals[R.r][c]) !== 0 || ehAfastLegenda_(A, R.r, c)) return;
        if (String(A.bgs[R.r][c]).toLowerCase() !== A.leg.outra.bg) return;
        var nota = A.notas[R.r][c], dn = dividirNotaOutraEscala_(nota), chave = dn.chave, nome0 = R.nome.replace(/\s+/g, ' ').trim();
        /* qualquer "0" verde (com ou sem anotação): o militar está em outra escala e não conta nesta */
        if (!vistos['v|' + nome0]) { vistos['v|' + nome0] = true; PREVIA_VERDE_.push([serialData_(d), nome0]); }
        if (!chave) return;
        var nome = nome0;
        if (dn.quem) { /* "ESCALA - NOME": quem vai de fato para essa escala é o militar citado depois do traço */
          var tq = resolverNomeNota_(dn.quem, A.chaves, true);
          nome = tq && tq.nome ? tq.nome.replace(/\s+/g, ' ').trim() : dn.quem.toUpperCase();
        }
        var origem = String(B.titulo || '').replace(/\s+/g, ' ').trim(), id = chave + '|' + nome;
        if (vistos[id]) return;
        vistos[id] = true;
        PREVIA_ALT_.push([serialData_(d), chave, nome + ' (Ref)']);
      });
    });
  });
}


/**
 * SENTINELA (DESARMADO) do dia: [quantos por dia (req), nomes]. Com o bloco "SD GD QG AD/1 DESARMADO" na aba Grad do mês, vale o bloco (req = quantidade
 * mais comum de "0" por dia no mês: 3 em dezembro, 1 em janeiro); sem o bloco, é o 4º militar do bloco "SD GD QG AD/1" (req = 1).
 */
function desarmadoDia_(ctx, d, G) {
  var dia = d.getDate(), blocoD = null, blocoQ = null;
  G.blocos.forEach(function (B) {
    var t = semAcento_(B.titulo).replace(/\s+/g, ' ').trim();
    if (/^SD GD QG AD\/1 DESARMADO/.test(t)) { if (!blocoD) blocoD = B; }
    else if (/^SD GD QG AD\/1/.test(t)) { if (!blocoQ) blocoQ = B; }
  });
  if (blocoD) {
    var chave = 'des|' + d.getFullYear() + '|' + d.getMonth();
    if (ctx[chave] == null) {
      var cont = {}, melhor = 1, nm = 0;
      for (var x = 1; x <= G.nDias; x++) { var q = zerosValidos_(G, blocoD, x).length; if (q) cont[q] = (cont[q] || 0) + 1; }
      Object.keys(cont).forEach(function (q) { if (cont[q] > nm || (cont[q] === nm && Number(q) > melhor)) { nm = cont[q]; melhor = Number(q); } });
      ctx[chave] = melhor;
    }
    return { req: ctx[chave], nomes: zerosValidos_(G, blocoD, dia).map(function (z) { return z.nome; }) };
  }
  var z4 = blocoQ ? zerosValidos_(G, blocoQ, dia) : [];
  return { req: 1, nomes: z4.length > 3 ? [z4[3].nome] : [] };
}

/**
 * Trocas de serviço (anotação na célula do "0") nos dias da prévia: [data, quem estava na grade, quem assume (*), escala].
 * @param {Range} datas intervalo com as datas da prévia
 * @param {any} tick use NOW() para recalcular a cada minuto
 * @return {Array} tabela
 * @customfunction
 */
function PREVIA_TROCAS(datas, tick) {
  var ctx = { abas: {} }, out = [];
  achatar_(datas).forEach(function (d) {
    if (!(d instanceof Date)) return;
    var dia = d.getDate();
    unirChaves_(ctx, d);
    [CFG.TIPO_GRAD, CFG.TIPO_CNDT].forEach(function (tipo) {
      var A = carregarAbaPrevia_(ctx, d, tipo);
      if (!A) return;
      A.blocos.forEach(function (B) {
        var c = colDia_(dia);
        B.rows.forEach(function (R) {
          if (num_(A.vals[R.r][c]) !== 0 || ehAfastLegenda_(A, R.r, c)) return;
          if (String(A.bgs[R.r][c]).toLowerCase() === A.leg.outra.bg) return;
          var nota = A.notas[R.r][c];
          if (!nota || !String(nota).trim()) return;
          var t = resolverNomeNota_(nota, A.chaves, true);
          if (t && t.key !== R.key) out.push([serialData_(d), R.nome.replace(/\s+/g, ' ').trim(), t.nome.replace(/\s+/g, ' ').trim() + ' *', B.titulo]);
        });
      });
    });
  });
  return out.length ? out : [['', '', '', '']];
}

/* ============================================================ MIGRAÇÃO DAS FÓRMULAS (sem abas de cache) */
function trocarRefsCache_(f) {
  var out = f;
  out = out.replace(/INDEX\(\s*CAL_CACHE!\$([A-Z])\$2:\$[A-Z]\$500\s*([,;])\s*MATCH\(\s*([^,;()]+?)\s*[,;]\s*CAL_CACHE!\$A\$2:\$A\$500\s*[,;]\s*0\s*\)\s*\)/g,
    function (m, col, sep, arg) {
      var lc = PREVIA_LOC.CAL[col];
      return lc ? 'INDEX($' + lc + '$2:$' + lc + '$8' + sep + ' MATCH(' + arg + sep + ' $L$2:$L$8' + sep + ' 0))' : m;
    });
  out = out.replace(/INDEX\(\s*ESCALADOS_CACHE!\$([A-Z]):\$[A-Z]\s*([,;])\s*MATCH\(\s*([^,;()]+?)\s*[,;]\s*ESCALADOS_CACHE!\$A:\$A\s*[,;]\s*0\s*\)\s*\)/g,
    function (m, col, sep, arg) {
      var lc = PREVIA_LOC.ESC[col];
      return lc ? 'INDEX($' + lc + '$2:$' + lc + '$8' + sep + ' MATCH(' + arg + sep + ' $L$2:$L$8' + sep + ' 0))' : m;
    });
  out = out.replace(/TROCAS_CACHE!\$([ABC])\$2:\$[ABC]\$500/g, function (m, col) { return '$' + PREVIA_LOC.TRC[col] + '$2:$' + PREVIA_LOC.TRC[col] + '$400'; });
  return out;
}

/** colunas inseridas à esquerda (ex.: DISP) em cada aba do mês: [data, k Grad, k Cndt e Praia]; as fórmulas da prévia somam esse deslocamento */
function layoutPrevia_(datas) {
  var out = [];
  for (var i = 0; i < 7; i++) {
    var d = datas[i], l = [serialData_(d), 0, 0];
    [CFG.TIPO_GRAD, CFG.TIPO_CNDT].forEach(function (t, j) {
      var sh = ss_().getSheetByName(CFG.MESES[d.getMonth()] + ' ' + t);
      if (sh) { try { l[1 + j] = colunasExtras_(sh); } catch (e) { l[1 + j] = 0; } }
    });
    out.push(l);
  }
  return out;
}

/** grava (por script, que tem permissão total) a tabela por dia e as trocas internas nas colunas ocultas L:AE e AG:AJ */
function atualizarTabelasInternas_(sh) {
  garantirGradePrevia_(sh);
  var datas = datasPrevia_(sh), cal = PREVIA_CAL([datas], 0), trc = PREVIA_TROCAS([datas], 0);
  sh.getRange(2, 12, cal.length, cal[0].length).setValues(cal);
  sh.getRange('AG2:AJ300').clearContent();
  sh.getRange(2, 33, trc.length, 4).setValues(trc);
  sh.getRange('BC2:BE8').setValues(layoutPrevia_(datas));
  sh.getRange('BG1:BI1').setValues([['Imbuhy: data', 'Serviço do 21º GAC (laranja)', 'Imbuhy: quem / PENDENTE / X']]).setFontWeight('bold').setBackground('#e8eaed').setWrap(true);
  sh.getRange('BG2:BG8').setNumberFormat('dd/mm/yyyy');
  if (PREVIA_IMB_.length) sh.getRange(2, 59, PREVIA_IMB_.length, 3).setValues(PREVIA_IMB_);
  sh.getRange('BK1:BM1').setValues([['Em outra escala: data', 'Escala da anotação', 'Militar (Ref)']]).setFontWeight('bold').setBackground('#e8eaed').setWrap(true);
  sh.getRange('BK2:BM200').clearContent(); /* 2..200 = internas; 201..400 = arquivos externos */
  sh.getRange('BK2:BK400').setNumberFormat('dd/mm/yyyy');
  sh.getRange('BS1:BX1').setValues([['Sentinela desarmado: data', 'Quantos por dia', 'Militar 1', 'Militar 2', 'Militar 3', 'Militar 4']]).setFontWeight('bold').setBackground('#e8eaed').setWrap(true);
  sh.getRange('BS2:BX8').clearContent();
  sh.getRange('BS2:BS8').setNumberFormat('dd/mm/yyyy');
  if (PREVIA_DES_.length) sh.getRange(2, 71, Math.min(PREVIA_DES_.length, 7), 6).setValues(PREVIA_DES_.slice(0, 7));
  sh.getRange('BO1:BP1').setValues([['"0" verde: data', 'Militar em outra escala (não conta)']]).setFontWeight('bold').setBackground('#e8eaed').setWrap(true);
  sh.getRange('BO2:BP600').clearContent();
  sh.getRange('BO2:BO600').setNumberFormat('dd/mm/yyyy');
  if (PREVIA_VERDE_.length) sh.getRange(2, 67, Math.min(PREVIA_VERDE_.length, 599), 2).setValues(PREVIA_VERDE_.slice(0, 599));
  if (PREVIA_ALT_.length) sh.getRange(2, 63, Math.min(PREVIA_ALT_.length, 199), 3).setValues(PREVIA_ALT_.slice(0, 199));
  carimboPrevia_(sh);
}

var CABECALHO_CAL_ = ['Data', 'QG: CMT GD (laranja)', 'QG: CB GD (laranja)', 'QG: GD (laranja)', 'QG: Mot POMN (laranja)', 'QG: Of Dia (laranja)', 'Dia vermelho (Grad)',
  'Dia vermelho (Cndt)', 'Portão 12h #1', 'Portão 12h #2', 'Portão 24h #1', 'Portão 24h #2', 'Portão 24h #3', 'Controle #1', 'Controle #2', 'Controle #3',
  'CB DIA #1 (mais antigo)', 'CB DIA #2', 'CB DIA #3', 'CB DIA #4', 'CB DIA: vagas do dia'];

/** a prévia precisa de 70 colunas (auxiliares até BR) e 600 linhas ANTES de qualquer fórmula/tabela que as use (referência fora da grade vira #REF! e a linha fica PENDENTE) */
function garantirGradePrevia_(sh) {
  if (sh.getMaxColumns() < 80) { var de = sh.getMaxColumns(); sh.insertColumnsAfter(de, 80 - de); sh.hideColumns(Math.max(12, de + 1), 80 - Math.max(11, de)); }
  if (sh.getMaxRows() < 600) sh.insertRowsAfter(sh.getMaxRows(), 600 - sh.getMaxRows());
}

/** títulos, formato de data e aviso nas colunas ocultas (L:BE); só apresentação, não altera os dados */
function formatarAuxPrevia_(sh) {
  var cab = '#e8eaed';
  sh.getRange(1, 12, 1, CABECALHO_CAL_.length).setValues([CABECALHO_CAL_]).setFontWeight('bold').setBackground(cab).setWrap(true);
  sh.getRange(1, 33, 1, 4).setValues([['Trocas (nesta planilha): data', 'Quem estava na escala', 'Quem assume (*)', 'Escala']]).setFontWeight('bold').setBackground(cab).setWrap(true);
  sh.getRange('AL1:AN1').setFontWeight('bold').setBackground(cab).setWrap(true);
  sh.getRange('AP1:AS1').setFontWeight('bold').setBackground(cab).setWrap(true);
  sh.getRange('AU1:AW1').setFontWeight('bold').setBackground(cab).setWrap(true);
  sh.getRange('AY1:BA1').setFontWeight('bold').setBackground(cab).setWrap(true);
  sh.getRange('BC1:BE1').setValues([['Layout das abas: data', 'Colunas extras (Grad)', 'Colunas extras (Cndt e Praia)']]).setFontWeight('bold').setBackground(cab).setWrap(true);
  ['L2:L8', 'AG2:AG300', 'AL2:AL8', 'AP2:AP300', 'AU2:AU8', 'AY2:AY8', 'BC2:BC8'].forEach(function (a) { sh.getRange(a).setNumberFormat('dd/mm/yyyy'); });
  sh.getRange('L10').setValue('Área auxiliar da prévia: preenchida por script (a cada alteração da planilha, a cada 10 min e em "Atualizar prévia"). Não edite.').setFontColor('#80868b');
}

function instalarAuxPrevia_(sh) {
  var precisa = 80 - sh.getMaxColumns();
  if (precisa > 0) sh.insertColumnsAfter(sh.getMaxColumns(), precisa);
  sh.getRange(1, 10, sh.getMaxRows(), 71).clearContent(); /* limpa colunas auxiliares (J:CB), inclusive restos de versões antigas */
  sh.hideColumns(12, 69);
  atualizarTabelasInternas_(sh);
  formatarAuxPrevia_(sh);
}

function colNum_(L) { var n = 0; for (var i = 0; i < L.length; i++) n = n * 26 + L.charCodeAt(i) - 64; return n; }

/* se as colunas auxiliares foram deslocadas (inserção/remoção de colunas), religa as referências às posições L/AG */
function normalizarHelpers_(f) {
  var out = f.replace(/INDEX\(\s*\$([A-Z]+)\$2:\$\1\$8\s*([,;])\s*MATCH\(\s*([^,;()]+?)\s*[,;]\s*\$([A-Z]+)\$2:\$\4\$8\s*[,;]\s*0\s*\)\s*\)/g,
    function (m, x, sep, arg, y) {
      if (y === 'AL' || y === 'AU' || y === 'AY' || y === 'BC' || y === 'BG' || y === 'BZ') return m; /* tabelas do Of Dia (AL) e do Atendimento (AU) não são a tabela por dia */
      var nx = 12 + colNum_(x) - colNum_(y);
      if (nx < 12 || nx > 31) return m;
      var L = colLetra_(nx - 1);
      return 'INDEX($' + L + '$2:$' + L + '$8' + sep + ' MATCH(' + arg + sep + ' $L$2:$L$8' + sep + ' 0))';
    });
  out = out.replace(/INDEX\(\s*\$([A-Z]+)\$2:\$\1\$400\s*([,;])\s*MATCH\(\s*1\s*[,;]\s*ARRAYFORMULA\(\(\s*\$([A-Z]+)\$2:\$\3\$400\s*=\s*([^)*]+?)\s*\)\s*\*\s*\(\s*\$([A-Z]+)\$2:\$\5\$400\s*=\s*TRIM\(nomeGrade/g,
    function (m, as, sep, da, arg) {
      return 'INDEX($AI$2:$AI$400' + sep + ' MATCH(1' + sep + ' ARRAYFORMULA(($AG$2:$AG$400=' + arg + ')*($AH$2:$AH$400=TRIM(nomeGrade';
    });
  return out;
}

/* serviços que normalmente não existem em todos os dias: sem ninguém escalado = "X" (e não PENDENTE) */
function opcionaisParaX_(f) {
  if (!/CONDUTOR DE TURISMO|SUPERVISOR DE PRAIA FBRB|Ct Aces Estr/.test(f)) return f;
  return f.replace(/(nomeGrade\s*=\s*""\s*[,;]\s*)"PENDENTE"/g, '$1"X"');
}

/* CB DIA: nos dias com menos de 4 (título "2 CB DIA"), as posições sem militar ficam "X" */
function cbDiaParaX_(f) {
  if (!/\$A[B-E]\$2:\$A[B-E]\$8/.test(f)) return f;
  return f.replace(/IF\(\s*nome\s*=\s*""\s*([,;])\s*"PENDENTE"\s*[,;]\s*nome\s*\)/g, function (m, sep) {
    return 'IF(nome=""' + sep + ' IF(INDEX($AB$2:$AB$8' + sep + ' MATCH(d' + sep + ' $L$2:$L$8' + sep + ' 0))=""' + sep + ' "PENDENTE"' + sep + ' "X")' + sep + ' nome)';
  });
}

/* meses de 31 dias: a coluna do dia 31 é a AI (dia + 3); intervalos até AH deixavam o último dia PENDENTE */
function estenderDia31_(f) { return /IMPORTRANGE/i.test(f) ? f.replace(/:AH(?=")/g, ':AI') : f; }

/* célula vazia = 0 no Sheets: FILTER(nomes, valores=0) pegaria militares sem serviço; só vale 0 numérico */
function zeroNumerico_(f) { return f.replace(/FILTER\(\s*nomes\s*([,;])\s*valores\s*=\s*0\s*\)/g, 'FILTER(nomes$1 ISNUMBER(valores)*(valores=0))'); }

/* "0" verde = militar de serviço em outra escala no dia: não conta nesta escala (a lista vem do script, colunas BO:BP) */
function excluirVerdes_(f) {
  if (/IMPORTRANGE/i.test(f) && /ARRAYFORMULA\(IF\(g=/.test(f) && f.indexOf('$BR$2') < 0) { /* só o Manobreiro (fórmula com gm): nos demais arquivos o verde é serviço normal */ /* Sgt Dia / Manobreiro: lista de "0" verdes dos arquivos externos (BQ:BR, gravada na atualização dos externos) */
    var mc = /=([A-Z]+)\$2\)/.exec(f), col = mc ? mc[1] : 'C';
    f = f.replace(/FILTER\(\s*n\s*([,;])\s*ISNUMBER\(v\)\*\(v=0\)\s*\)/g, function (m, sp) {
      return 'FILTER(n' + sp + ' ISNUMBER(v)*(v=0)*ISNA(MATCH(TRIM(n)' + sp + ' IFERROR(FILTER($BR$2:$BR$600' + sp + ' $BQ$2:$BQ$600=' + col + '$2)' + sp + ' "")' + sp + ' 0)))';
    });
  }
  if (f.indexOf('$BP$2') >= 0 || !/LET\(\s*d\s*[,;]/.test(f)) return f;
  return f.replace(/FILTER\(\s*nomes\s*([,;])\s*ISNUMBER\(valores\)\*\(valores=0\)\s*\)/g, function (m, sp) {
    return 'FILTER(nomes' + sp + ' ISNUMBER(valores)*(valores=0)*ISNA(MATCH(TRIM(nomes)' + sp + ' IFERROR(FILTER($BP$2:$BP$600' + sp + ' $BO$2:$BO$600=d)' + sp + ' "")' + sp + ' 0)))';
  });
}

/**
 * Fórmulas que leem as abas do mês por INDIRECT (coluna do nome = E, nº = C, dias a partir da F) passam a somar o nº de colunas
 * inseridas à esquerda (ex.: DISP), informado pelo script na tabela oculta BC:BE de cada prévia. Idempotente.
 */
function ajustarLayoutFormula_(f) {
  if (!/INDIRECT/i.test(f)) return f;
  var kref = /Cndt/i.test(f) ? '$BE$2:$BE$8' : '$BD$2:$BD$8';
  var K = 'INDEX(' + kref + ',MATCH(d,$BC$2:$BC$8,0))';
  function letra(base) { return 'SUBSTITUTE(ADDRESS(1,' + base + '+' + K + ',4),"1","")'; }
  function loc(x) { return localizarFormula_(x); }
  var out = f;
  out = out.replace(/DAY\(d\)\s*\+\s*5(?!\s*\+\s*INDEX\(\$B[DE]\$2)/g, function () { return 'DAY(d) + 5 + ' + loc(K); });
  out = out.replace(/"'!E:E"/g, function () { return loc('"\'!" & ' + letra(5) + ' & ":" & ' + letra(5)); });
  out = out.replace(/"'!D:D"/g, function () { return loc('"\'!" & ' + letra(4) + ' & ":" & ' + letra(4)); });
  out = out.replace(/"'!C:C"/g, function () { return loc('"\'!" & ' + letra(3) + ' & ":" & ' + letra(3)); });
  out = out.replace(/"'!E"/g, function () { return loc('"\'!" & ' + letra(5)); });
  out = out.replace(/":E"/g, function () { return loc('":" & ' + letra(5)); });
  return out;
}

function ajustarFormulaPrevia_(f) { return ajustarLayoutFormula_(excluirVerdes_(zeroNumerico_(estenderDia31_(cbDiaParaX_(opcionaisParaX_(normalizarHelpers_(trocarRefsCache_(f)))))))); }


/* ============================================================ PERMANÊNCIA PNR (escala na aba Grad, em tempo real) */
function fxPermanencia_(L) {
  /* título do bloco ("PERMANÊNCIA PNR"): procura nas colunas E, D, B, C e A; somente o texto "PERMANÊNCIA PNR" (sem aceitar outros blocos com PNR) */
  var lblPnr = 'NA()', cols = ['C', 'D', 'E'], pad = ['*PERMAN*PNR*']; /* só o título completo: "PNR ARARIBOIA" é outra escala */
  pad.forEach(function (pt) { cols.forEach(function (c) { lblPnr = 'IFERROR(MATCH("' + pt + '",INDIRECT("\'"&aba&"\'!' + c + ':' + c + '"),0),' + lblPnr + ')'; }); });
  return '=IFERROR(LET(d,' + L + '$2,aba,CHOOSE(MONTH(d),"Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez")&" Grad",col,DAY(d)+5,' +
    'lbl,' + lblPnr + ',' +
    'faixa,INDIRECT("\'"&aba&"\'!E"&(lbl+2)&":E"&(lbl+61)),' +
    'fim,IFERROR(MATCH(TRUE,ARRAYFORMULA(TRIM(faixa)=""),0),60)-1,' +
    'nomes,INDIRECT("\'"&aba&"\'!E"&(lbl+2)&":E"&(lbl+1+fim)),' +
    'valores,INDIRECT("\'"&aba&"\'!"&ADDRESS(lbl+2,col)&":"&ADDRESS(lbl+1+fim,col)),' +
    'sel,IFERROR(FILTER(nomes,ISNUMBER(valores)*(valores=0)),""),' /* célula vazia = 0 no Sheets: só conta 0 numérico */ +
    'IF(INDEX(sel,1)="","X",TEXTJOIN(" / ",TRUE,MAP(sel,LAMBDA(n,' +
    'IFERROR(INDEX($AI$2:$AI$400,MATCH(1,ARRAYFORMULA(($AG$2:$AG$400=d)*($AH$2:$AH$400=TRIM(n))),0)),REGEXREPLACE(TRIM(n)," *\\(.*\\) *$",""))))))),"PENDENTE")';
}

/** preenche a linha "PERMANÊNCIA PNR" da prévia (C:I) com a fórmula que lê o bloco PNR da aba Grad do mês */
function preencherPermanencia_(sh) {
  var lr = sh.getLastRow(), v = sh.getRange(1, 1, lr, 2).getValues(), achou = 0;
  for (var r = 3; r < lr; r++) {
    if (semAcento_(v[r][0] + ' ' + v[r][1]).indexOf('PERMANENCIA PNR') >= 0) { achou = r + 1; break; }
  }
  if (!achou) return false;
  for (var c = 0; c < 7; c++) sh.getRange(achou, 3 + c).setFormula(localizarFormula_(ajustarLayoutFormula_(excluirVerdes_(fxPermanencia_(colLetra_(2 + c))))));
  return true;
}

/* ============================================================ CB DIA (linhas pela posição na escala: mais antigo = mais acima) */
function posicaoCbDia_(rotulo) {
  var t = semAcento_(rotulo);
  if (/^CB DIA 2\S*\s*BO$/.test(t)) return 1;
  if (/^CB DIA 1\S*\s*BO$/.test(t)) return 2;
  if (/^CB DIA BIA C\s*\/\s*DMSF$/.test(t) || /^CB DIA DMSF$/.test(t)) return 3;
  if (/^CB DIA BIA C$/.test(t)) return 4;
  return 0;
}

/** CB DIA 2ª BO = 1º militar do bloco (mais antigo), 1ª BO = 2º, BIA C/DMSF = 3º (o 4º só existe na grade antiga de 4 CB DIA).
 *  Sem ninguém na posição: PENDENTE se a posição cabe nas vagas do dia (título "N CB DIA"), senão X. */
function preencherCbDia_(sh) {
  var lr = sh.getLastRow(), v = sh.getRange(1, 1, lr, 2).getValues(), n = 0, cols = ['AB', 'AC', 'AD', 'AE'];
  for (var r = 3; r < lr; r++) {
    var pos = posicaoCbDia_(v[r][1] || v[r][0]);
    if (!pos) continue;
    for (var c = 0; c < 7; c++) {
      var L = colLetra_(2 + c), K = 'MATCH(' + L + '$2,$L$2:$L$8,0)', R = function (col) { return 'INDEX($' + col + '$2:$' + col + '$8,k)'; };
      var antigo = 'IF(nm<>"",nm,IF(vg<>"",IF(' + pos + '<=vg,"PENDENTE","X"),IF(' + R('AB') + '="","PENDENTE","X")))', corpo;
      if (pos === 2) corpo = 'IF(vg=2,"X",LET(nm,' + R('AC') + ',' + antigo + '))'; /* com só 2 CB DIA: o 1º fica na primeira posição, o 2º na última e a do meio fica X */
      else if (pos === 3) corpo = 'IF(vg=2,LET(nm,' + R('AC') + ',IF(nm<>"",nm,"PENDENTE")),LET(nm,' + R('AD') + ',' + antigo + '))';
      else corpo = 'LET(nm,' + R(cols[pos - 1]) + ',' + antigo + ')';
      var f = '=IFERROR(LET(k,' + K + ',vg,INDEX($AF$2:$AF$8,k),' + corpo + '),"PENDENTE")';
      sh.getRange(r + 1, 3 + c).setFormula(localizarFormula_(f));
    }
    n++;
  }
  return n;
}


/* ============================================================ COMPLETAR PENDENTE COM MILITAR DE OUTRA ESCALA */
/* escalas cujo nome na anotação do "0" verde não é o rótulo da linha da prévia: [regex do rótulo, padrão da anotação, opções].
 * sem: anotações que NÃO valem para a linha; x: a linha também é completada quando mostra "X" (hoje vale para todas: anotação para o dia = a escala tem serviço). */
var ALTERNATIVAS_ALIAS_ = [
  [/^SENTINELA.*DESARMADO/, '^SD GD QG.*DESARMADO', { x: 1 }],
  [/^SENTINELA/, '^(SD GD QG|SENTINELA)', { sem: 'DESARMADO', x: 1 }],
  [/^(PORTAO|CONTROLE DE ACESSO)/, '^POMN', { x: 1 }],
  [/^SUPERVISOR DE PRAIA AO IMB/, '^SUPERVISOR DE PRAIA.*IMB', { x: 1 }],
  [/^SUPERVISOR$/, '^SUPERVISOR DE PRAIA FBRB', { x: 1 }],
  [/^CONDUTOR DE TURISMO/, '^CONDUTOR DE TURISMO', { x: 1 }]
];
var MARCA_ALT_ = 'orig_alt';

function desembrulharAlt_(f) {
  /* a fórmula lida pode vir com ";" (planilha em português) ou ","; desfaz todas as camadas (versões antigas empilhavam uma a cada atualização) */
  var re = /^=LET\(orig_alt[,;]\(/;
  while (re.test(f)) {
    var ini = re.exec(f)[0].length, i = Math.max(f.lastIndexOf('IF(' + MARCA_ALT_ + '="PENDENTE"'), f.lastIndexOf('IF(OR(' + MARCA_ALT_ + '="PENDENTE"'));
    if (i < ini) break;
    f = '=' + f.substring(ini, i - 2);
  }
  return f;
}

/** {pad, sem, x} para um rótulo de linha da prévia: apelidos conhecidos; senão o rótulo inteiro e as 2 primeiras palavras */
function padraoLinha_(rot) {
  var t = semAcento_(rot).replace(/\([^)]*\)/g, ' ').replace(/[^A-Z0-9 \/\-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length < 3 || /^CB DIA/.test(t)) return null; /* CB DIA: as vagas já são completadas pela tabela da prévia (AB:AE) */
  var orig = semAcento_(rot).replace(/\s+/g, ' ').trim();
  for (var k = 0; k < ALTERNATIVAS_ALIAS_.length; k++) if (ALTERNATIVAS_ALIAS_[k][0].test(orig) || ALTERNATIVAS_ALIAS_[k][0].test(t)) return { pad: ALTERNATIVAS_ALIAS_[k][1], sem: ALTERNATIVAS_ALIAS_[k][2].sem || '', x: !!ALTERNATIVAS_ALIAS_[k][2].x };
  var alt = {}, p = t.split(' ');
  alt[t] = 1;
  if (p.length > 2) alt[p.slice(0, 2).join(' ')] = 1;
  return { pad: '^(' + Object.keys(alt).join('|') + ')', sem: '', x: true };
}

/**
 * Em TODAS as linhas da prévia que são fórmulas: célula PENDENTE passa a mostrar o militar marcado em outra escala (0 verde com anotação da escala) naquele dia, no formato "NOME (Ref)".
 * A anotação é ligada à linha pelo rótulo (ex.: "Cb Dia" -> CB DIA..., "Sd Gd QG AD/1" -> SENTINELA). Cada linha pendente pega o próximo militar da lista; sem candidato, continua PENDENTE. Idempotente.
 */
function aplicarAlternativas_(sh) {
  var lr = sh.getLastRow(), v = sh.getRange(1, 1, lr, 2).getValues(), grupos = {}, lin = [], rot = '', sec = '';
  for (var r = 3; r < lr; r++) {
    var a = semAcento_(String(v[r][0] || '')).replace(/\s+/g, ' ').trim(), b = semAcento_(String(v[r][1] || '')).replace(/\s+/g, ' ').trim();
    if (a) sec = a;
    if (b) rot = b; else if (a) rot = a; /* linha sem rótulo continua a escala de cima */
    var pd = padraoLinha_(rot);
    if (!pd) continue;
    var g = pd.pad + '@' + sec;
    (grupos[g] = grupos[g] || []).push(r + 1);
    lin.push({ r: r + 1, pad: pd.pad, sem: pd.sem, x: pd.x, g: g });
  }
  var n = 0;
  lin.forEach(function (x) {
    var antes = grupos[x.g].filter(function (q) { return q < x.r; });
    var fs = sh.getRange(x.r, 3, 1, 7).getFormulas()[0];
    for (var c = 0; c < 7; c++) {
      var f = fs[c];
      if (!f) continue;
      var L = colLetra_(2 + c), interno = desembrulharAlt_(f).replace(/^=/, ''), ja = antes.length ? ',ISNA(MATCH($BM$2:$BM$400,{' + antes.map(function (q) { return L + q; }).join(',') + '},0))' : ''; /* não repete militar já mostrado nas linhas de cima da mesma escala */
      var nw = '=LET(' + MARCA_ALT_ + ',(' + interno + '),IF(' + (x.x ? 'OR(' + MARCA_ALT_ + '="PENDENTE",' + MARCA_ALT_ + '="X")' : MARCA_ALT_ + '="PENDENTE"') + ',IFERROR(INDEX(FILTER($BM$2:$BM$400,$BK$2:$BK$400=' + L + '$2,REGEXMATCH($BL$2:$BL$400,"' + x.pad + '")' + (x.sem ? ',NOT(REGEXMATCH($BL$2:$BL$400,"' + x.sem + '"))' : '') + ja + '),1),' + MARCA_ALT_ + '),' + MARCA_ALT_ + '))';
      var fin = localizarFormula_(nw);
      if (fin !== f) { sh.getRange(x.r, 3 + c).setFormula(fin); n++; }
    }
  });
  return n;
}

/** Troca as referências às abas CAL/TROCAS/ESCALADOS_CACHE por fórmulas locais. Devolve {alteradas, externas[]}. */
function migrarPrevia_(sh) {
  garantirGradePrevia_(sh);
  var lr = sh.getLastRow(), forms = sh.getRange(1, 1, lr, 9).getFormulas(), alteradas = 0, externas = {};
  for (var r = 0; r < forms.length; r++) {
    var novos = forms[r].slice(), mudou = false;
    for (var c = 0; c < 9; c++) {
      var f = forms[r][c];
      if (!f) continue;
      var novo = ajustarFormulaPrevia_(f);
      if (novo !== f) { novos[c] = novo; mudou = true; alteradas++; }
      var m = /(OF_DIA|SGT_DIA|MANOBREIRO|ATENDIMENTO|CAL|TROCAS|ESCALADOS)_CACHE/.exec(novo);
      if (m) externas[m[1]] = true;
    }
    if (!mudou) continue;
    /* grava em blocos de células consecutivas que são fórmulas (uma chamada por trecho, em vez de uma por célula) */
    var c0 = 0;
    while (c0 < 9) {
      if (!forms[r][c0]) { c0++; continue; }
      var c1 = c0;
      while (c1 + 1 < 9 && forms[r][c1 + 1]) c1++;
      var ch = false;
      for (var q = c0; q <= c1; q++) if (novos[q] !== forms[r][q]) ch = true;
      if (ch) sh.getRange(r + 1, c0 + 1, 1, c1 - c0 + 1).setFormulas([novos.slice(c0, c1 + 1)]);
      c0 = c1 + 1;
    }
  }
  instalarAuxPrevia_(sh);
  try { garantirLinhaImbuhy_(sh); } catch (e) { Logger.log('Linha do Imbuhy: ' + e.message); }
  try { garantirSentinelaDesarmado_(sh); } catch (e) { Logger.log('Sentinela desarmado: ' + e.message); }
  try { preencherPermanencia_(sh); } catch (e) { Logger.log('Permanência PNR: ' + e.message); }
  try { preencherCbDia_(sh); } catch (e) { Logger.log('CB DIA: ' + e.message); }
  try { aplicarAlternativas_(sh); } catch (e) { Logger.log('Alternativas (outra escala): ' + e.message); }
  return { alteradas: alteradas, externas: Object.keys(externas) };
}

function abasPrevia_() {
  return ss_().getSheets().filter(function (s) { return /^Pr[eé]via/i.test(s.getName()); });
}

/* ============================================================ MENU */
var ABAS_CACHE_ = ['CAL_CACHE', 'TROCAS_CACHE', 'ESCALADOS_CACHE', 'OF_DIA_CACHE', 'SGT_DIA_CACHE', 'MANOBREIRO_CACHE', 'ATENDIMENTO_CACHE'];

function refsCache_(sh) {
  var lr = sh.getLastRow(), forms = sh.getRange(1, 1, lr, 9).getFormulas(), achou = {};
  forms.forEach(function (l) { l.forEach(function (f) { var m = f && /([A-Z_]+_CACHE)/.exec(f); if (m) achou[m[1]] = true; }); });
  return Object.keys(achou);
}

/** carimbo visível (J1) com a hora da última atualização feita pelo script */
function carimboPrevia_(sh) {
  var t = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM HH:mm:ss');
  sh.getRange('J1').setValue('Atualizado pelo script em ' + t).setFontColor('#9aa0a6').setFontSize(8);
}

/** conta as células PENDENTE/erro de uma prévia e lista onde estão */
function pendenciasPrevia_(sh) {
  var lr = sh.getLastRow(), out = { n: 0, linhas: {} };
  if (lr < 4) return out;
  var v = sh.getRange(1, 1, lr, 9).getDisplayValues();
  for (var r = 3; r < lr; r++) for (var c = 2; c < 9; c++) {
    var t = String(v[r][c]).trim();
    if (t === 'PENDENTE' || /^#(ERROR|REF|N\/A|VALUE|NAME)/i.test(t) || /^Loading|^Carregando/i.test(t)) {
      out.n++;
      var rot = String(v[r][1]).trim() || String(v[r][0]).trim() || ('linha ' + (r + 1));
      out.linhas[rot] = (out.linhas[rot] || []).concat(String(v[1][c]).trim() || ('col ' + (c + 1)));
    }
  }
  return out;
}

function mnuAtualizarPrevia() {
  var ui = SpreadsheetApp.getUi();
  try {
    ss_().setRecalculationInterval(SpreadsheetApp.RecalculationInterval.MINUTE);
    var tot = 0, previas = [], avisos = [], pendentes = {}, objs = [], ajustes = {};
    abasPrevia_().forEach(function (sh) {
      var r;
      try { r = migrarPrevia_(sh); } catch (e) { avisos.push(sh.getName() + ': ' + e.message); return; }
      tot += r.alteradas;
      ajustes[sh.getName()] = r.alteradas;
      try {
        var x = atualizarExternosPrevia_(sh, true);
        x.avisos.forEach(function (a) { avisos.push(sh.getName() + ': ' + a); });
      } catch (e) { avisos.push(sh.getName() + ': ' + e.message); }
      try { atualizarTabelasInternas_(sh); } catch (e) { avisos.push(sh.getName() + ': ' + e.message); }
      objs.push(sh);
      refsCache_(sh).forEach(function (c) { pendentes[c] = true; });
    });
    try { var vg = sincVerdesGuarda_(); (vg.avisos || []).forEach(function (a) { avisos.push('Cores da guarda: ' + a); }); } catch (e) { avisos.push('Cores da guarda: ' + e.message); }
    var novoGatilho = garantirTriggerExternos_();
    SpreadsheetApp.flush();
    Utilities.sleep(2500); /* tempo para o IMPORTRANGE (Sgt Dia e Manobreiro) carregar */
    objs.forEach(function (sh) { previas.push({ nome: sh.getName(), p: pendenciasPrevia_(sh) }); });
    var totPend = previas.reduce(function (a, x) { return a + x.p.n; }, 0);
    var agora = Utilities.formatDate(new Date(), 'America/Sao_Paulo', "dd/MM/yyyy 'às' HH:mm:ss");
    var pend = Object.keys(pendentes);

    var h = '<h2 style="margin-top:0">Atualizar prévia</h2>' +
      '<p class="mu">Atualizado em ' + agora + '</p>' +
      '<div class="cards"><div class="card"><b>' + previas.length + '</b><span>prévia(s) verificada(s)</span></div>' +
      '<div class="card"><b>' + tot + '</b><span>fórmula(s) ajustada(s)</span></div>' +
      '<div class="card' + (totPend ? ' bad' : '') + '"><b>' + totPend + '</b><span>célula(s) pendente(s)</span></div></div>';
    h += totPend ? '<p class="erro"><b>Ainda há pendências.</b> Veja abaixo onde estão.</p>' : '<p class="ok"><b>✔ Prévia atualizada.</b> Nenhuma célula pendente.</p>';
    previas.forEach(function (x) {
      h += '<details' + (x.p.n ? ' open' : '') + '><summary>' + esc_(x.nome) + ' — ' + (x.p.n ? '<span class="erro">' + x.p.n + ' pendente(s)</span>' : '<span class="ok">completa</span>') + ' <span class="mu">· ' + (ajustes[x.nome] || 0) + ' fórmula(s) ajustada(s)</span></summary>';
      var ks = Object.keys(x.p.linhas);
      if (!ks.length) h += '<p class="mu">Todas as linhas preenchidas.</p>';
      else { h += '<table><tr><th>Linha</th><th>Dias pendentes</th></tr>'; ks.forEach(function (k) { h += '<tr><td>' + esc_(k) + '</td><td>' + esc_(x.p.linhas[k].join(' · ').replace(/\s+/g, ' ')) + '</td></tr>'; }); h += '</table>'; }
      h += '</details>';
    });
    if (avisos.length) h += '<details open><summary class="erro">⚠ Avisos (' + avisos.length + ')</summary><ul>' + avisos.slice(0, 10).map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul></details>';
    if (pend.length) h += '<p class="erro">Ainda há fórmulas lendo as abas de cache: ' + esc_(pend.join(', ')) + '.</p>';
    var existentes = ABAS_CACHE_.filter(function (n) { return ss_().getSheetByName(n); });
    if (!pend.length && existentes.length) h += '<p class="mu">Abas de cache que não são mais usadas (pode apagá-las): ' + esc_(existentes.join(', ')) + '.</p>';
    h += '<details><summary>Como a prévia se mantém atualizada</summary><ul>' +
      '<li><b>Escalas da própria planilha:</b> tempo real (fórmulas).</li>' +
      '<li><b>Cores e anotações</b> (portões, CB DIA, trocas): a cada alteração da planilha (até 1x a cada 20 s) e a cada 5 min — anotação nova não dispara o aviso de alteração, então pode levar até 5 min ou use “Atualizar prévia”.</li>' +
      '<li><b>Of Dia, Atendimento, Mot Dia, Mot PoMN e trocas dos arquivos externos:</b> lidos por script a cada 10 min' + (novoGatilho ? ' <i>(gatilho criado agora)</i>' : '') + ', ou ao rodar esta função.</li>' +
      '<li><b>Sgt Dia e Manobreiro:</b> IMPORTRANGE em tempo real. Se ficar PENDENTE, clique nas células cinzas J2:J4 da prévia e escolha “Permitir acesso” (uma vez por arquivo).</li>' +
      '<li>Em cada prévia, a célula <b>J1</b> (cinza, à direita da tabela) mostra a hora da última atualização feita pelo script.</li></ul></details>' +
      '<button class="p" onclick="google.script.host.close()">OK</button>';
    mostrarHtml_(h, 'Atualizar prévia', 560, 560);

  } catch (e) { mostrarErro_('Atualizar prévia', e.message); }
}

function vermelhoParaData_(dt) {
  var sh = ss_().getSheetByName(CFG.MESES[dt.getMonth()] + ' ' + CFG.TIPO_GRAD);
  if (sh) {
    try {
      var A = lerAba_(sh, dt.getMonth(), dt.getFullYear());
      if (A.topo != null) return String(A.bgs[A.topo + 1][colDia_(dt.getDate())]).toLowerCase() === CFG.COR.VERMELHO;
    } catch (e) { /* usa o calendário padrão */ }
  }
  return ehVermelhoData_(dt);
}

function nomePrevia_(ini) {
  var fim = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 6);
  return ini.getMonth() === fim.getMonth() ?
    'Prévia ' + ini.getDate() + ' - ' + fim.getDate() + ' ' + CFG.MESES[fim.getMonth()] :
    'Prévia ' + ini.getDate() + ' ' + CFG.MESES[ini.getMonth()] + ' - ' + fim.getDate() + ' ' + CFG.MESES[fim.getMonth()];
}

function vermelhoFlags_(ini) {
  var out = [];
  for (var i = 0; i < 7; i++) out.push(!!vermelhoParaData_(new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + i)));
  return out;
}

/** o corpo da prévia acompanha o tipo do dia: colunas de escala vermelha (sáb, dom, feriado) copiam o formato de uma coluna vermelha do Modelo, as demais o de uma coluna normal.
 *  Copia o formato direto do Modelo (getBackgrounds mistura formatação condicional e não serve para isso). */
function ajustarCorpoPrevia_(sh, modelo, flags) {
  var cab = modelo.getRange(2, 3, 1, 7).getBackgrounds()[0].map(function (c) { return String(c).toLowerCase(); });
  var isRed = cab.map(function (c) { return c === PREVIA_COR.CAB_VERMELHO; });
  var rj = isRed.indexOf(true), nj = isRed.indexOf(false), lr = Math.min(sh.getLastRow(), modelo.getLastRow());
  if (rj < 0 || nj < 0 || lr < 6) return;
  for (var j = 0; j < 7; j++) {
    if (isRed[j] === flags[j]) continue;
    modelo.getRange(6, 3 + (flags[j] ? rj : nj), lr - 5, 1).copyTo(sh.getRange(6, 3 + j, lr - 5, 1), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  }
}

function criarPrevia_(ini) {
  var ss = ss_(), modelo = ss.getSheetByName('Prévia - Modelo');
  if (!modelo) throw new Error('A aba "Prévia - Modelo" não existe.');
  var nome = nomePrevia_(ini);
  if (ss.getSheetByName(nome)) throw new Error('A aba "' + nome + '" já existe.');
  var sh = modelo.copyTo(ss), avisos = [];
  try {
    sh.setName(nome);
    sh.showSheet();
    sh.getRange('C2').setValue(ini);
    var vermelhos = [], normais = [], parada = [];
    for (var i = 0; i < 7; i++) {
      var dt = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + i), v = vermelhoParaData_(dt), col = 3 + i;
      (v ? vermelhos : normais).push([2, col], [3, col], [4, col]);
      parada.push(v ? 'PARADA DIÁRIA: 7h' : 'PARADA DIÁRIA: 8h');
    }
    vermelhos.forEach(function (p) { sh.getRange(p[0], p[1]).setBackground(PREVIA_COR.CAB_VERMELHO); });
    normais.forEach(function (p) { sh.getRange(p[0], p[1]).setBackground(PREVIA_COR.CAB_NORMAL); });
    sh.getRange(4, 3, 1, 7).setValues([parada]);
    ajustarCorpoPrevia_(sh, modelo, vermelhoFlags_(ini));
    /* a nova aba fica à frente das outras prévias */
    var primeira = abasPrevia_().filter(function (s) { return s.getSheetId() !== sh.getSheetId() && !s.isSheetHidden(); })[0];
    try { ss.setActiveSheet(sh); ss.moveActiveSheet(primeira ? primeira.getIndex() : ss.getNumSheets()); } catch (e) { Logger.log('Posição da aba: ' + e.message); } /* pelo app (sem planilha aberta) isto pode falhar; a prévia continua válida */
    migrarPrevia_(sh);
    var ax = atualizarExternosPrevia_(sh, true);
    avisos = ax.avisos || [];
  } catch (e) { ss.deleteSheet(sh); throw e; }
  SpreadsheetApp.flush();
  Utilities.sleep(2000); /* tempo para o IMPORTRANGE carregar antes de contar as pendências */
  var pend = { n: 0, linhas: {} };
  try { pend = pendenciasPrevia_(sh); } catch (e) { /* o relatório segue sem a contagem */ }
  var flags = vermelhoFlags_(ini), dias = flags.map(function (v, i) {
    var dt = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + i);
    return { d: ('0' + dt.getDate()).slice(-2) + '/' + ('0' + (dt.getMonth() + 1)).slice(-2), sem: CFG.DIAS[dt.getDay()], verm: v, parada: v ? '7h' : '8h' };
  });
  return { nome: nome, rotulo: rotuloSemana_(ini), dias: dias, avisos: avisos, pend: pend.n, pendLinhas: Object.keys(pend.linhas).map(function (k) { return k + ' (' + pend.linhas[k].join(', ').replace(/\s+/g, ' ') + ')'; }) };
}

function rotuloSemana_(ini) {
  var fim = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 6);
  return ini.getMonth() === fim.getMonth() ? ini.getDate() + ' – ' + fim.getDate() + ' ' + CFG.MESES[fim.getMonth()] :
    ini.getDate() + ' ' + CFG.MESES[ini.getMonth()] + ' – ' + fim.getDate() + ' ' + CFG.MESES[fim.getMonth()];
}

/** semanas (quarta a terça) para escolher: de 2 semanas atrás até 14 à frente */
function apiPreviaSemanas() {
  var hoje = new Date(), h0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  var ini = new Date(h0); ini.setDate(ini.getDate() - ((ini.getDay() + 4) % 7)); /* quarta-feira desta semana (ou a mais recente) */
  ini.setDate(ini.getDate() - 14);
  var out = [], sugerida = false;
  for (var i = 0; i < 17; i++) {
    var d = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 7 * i), fim = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6);
    var existe = !!ss_().getSheetByName(nomePrevia_(d)), sug = false;
    if (!existe && !sugerida && fim >= h0) { sug = true; sugerida = true; }
    out.push({ iso: isoData_(d), rotulo: rotuloSemana_(d), ano: d.getFullYear(), existe: existe, sugerida: sug, atual: d <= h0 && h0 <= fim });
  }
  return out;
}

function apiCriarPrevia(iso) { return criarPrevia_(parseIso_(iso)); }

function mnuAdicionarPrevia() {
  var h = '<style>.g{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}.w{border:1px solid #dadce0;border-radius:10px;padding:9px 12px;cursor:pointer;position:relative;margin:0}' +
    '.w:has(input:checked){border-color:#1a73e8;background:#e8f0fe}.w input{display:none}.w b{display:block;font-size:15px}.w small{color:#5f6368}' +
    '.w.ex{opacity:.45;cursor:not-allowed;background:#f1f3f4}.tag{position:absolute;right:8px;top:8px;font-size:10px;border-radius:8px;padding:1px 7px;background:#e6f4ea;color:#137333}' +
    '.ban{border-radius:10px;padding:8px 12px;margin:4px 0 8px}.okb{background:#e6f4ea;color:#137333}.lar{display:inline-block;min-width:22px;text-align:center;border-radius:10px;background:#5f6368;color:#fff;font-weight:600;padding:0 8px}.lar.vm{background:#cc0000}.tag.at{background:#fef7e0;color:#b06000}.tag.cx{background:#f1f3f4;color:#5f6368}.ano{grid-column:1/-1;color:#5f6368;font-size:11px;text-transform:uppercase;margin-top:4px}</style>' +
    '<h3 style="margin-top:0">Adicionar prévia semanal</h3><p id="sub" style="color:#5f6368;margin:2px 0">Escolha a semana (quarta a terça). A aba é criada a partir de “Prévia - Modelo”.</p>' +
    '<div class="g" id="g">Carregando…</div><button class="p" id="ok" disabled onclick="criar()">Criar prévia</button><button id="cancel" onclick="google.script.host.close()">Cancelar</button>' +
    '<div id="out" style="display:none;margin-top:10px"></div>' +
    '<script>function $(i){return document.getElementById(i)}var ESC=null;' +
    'google.script.run.withSuccessHandler(function(l){var h="",ano=0;l.forEach(function(s,i){if(s.ano!==ano){ano=s.ano;h+="<div class=ano>"+ano+"</div>"}' +
    'h+="<label class=\\"w"+(s.existe?" ex":"")+"\\"><input type=radio name=s value="+s.iso+(s.existe?" disabled":"")+(s.sugerida?" checked":"")+" onchange=sel()><b>"+s.rotulo+"</b><small>"+(s.atual?"semana atual":"quarta a terça")+"</small>"+' +
    '(s.existe?"<span class=\\"tag cx\\">já criada</span>":s.sugerida?"<span class=tag>sugerida</span>":s.atual?"<span class=\\"tag at\\">atual</span>":"")+"</label>"});$("g").innerHTML=h;sel()}).apiPreviaSemanas();' +
    'function sel(){$("ok").disabled=!document.querySelector("input[name=s]:checked")}' +
    'function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;")}' +
    'function resp(r){var h="",nv=r.dias.filter(function(x){return x.verm}).length;$("g").style.display="none";$("ok").style.display="none";$("cancel").style.display="none";$("sub").style.display="none";' +
    'var o=$("out");o.style.display="block";o.className="";' +
    'h+="<div class=\\"ban okb\\"><b>✅ Prévia criada</b><br><span class=mu>"+esc(r.nome)+" · semana "+esc(r.rotulo)+"</span></div>";' +
    'h+="<div class=cards><div class=card><b>7</b><span>dias (quarta a terça)</span></div><div class=card><b>"+nv+"</b><span>dia(s) de escala vermelha</span></div><div class=\\"card"+(r.pend?" bad":"")+"\\"><b>"+r.pend+"</b><span>célula(s) pendente(s)</span></div></div>";' +
    'h+="<table><tr><th>Dia</th><th>Semana</th><th>Escala</th><th>Parada diária</th></tr>";' +
    'r.dias.forEach(function(x){h+="<tr><td class=num>"+x.d+"</td><td>"+esc(x.sem)+"</td><td><span class=\\""+(x.verm?"lar vm":"lar")+"\\">"+(x.verm?"vermelha":"preta")+"</span></td><td class=mu>"+x.parada+"</td></tr>"});h+="</table>";' +
    'if(r.pend){h+="<details open><summary class=erro>Pendências ("+r.pend+")</summary><ul>";r.pendLinhas.forEach(function(x){h+="<li>"+esc(x)+"</li>"});h+="</ul><p class=mu>Sgt Dia e Manobreiro leem os arquivos externos: se continuarem PENDENTE, clique nas células cinzas J2:J4 e escolha “Permitir acesso”. Depois use “Atualizar prévia”.</p></details>"}' +
    'if(r.avisos.length){h+="<details open><summary class=erro>⚠ Avisos ("+r.avisos.length+")</summary><ul>";r.avisos.forEach(function(a){h+="<li>"+esc(a)+"</li>"});h+="</ul></details>"}' +
    'h+="<p class=mu>A célula J1 da prévia mostra a hora da última atualização feita pelo script.</p><button class=p onclick=\\"google.script.host.close()\\">Concluir</button>";' +
    'o.innerHTML=h}' +
    'function criar(){var v=document.querySelector("input[name=s]:checked").value;$("ok").disabled=true;$("out").style.display="block";$("out").textContent="Criando a prévia… (pode levar alguns segundos)";' +
    'google.script.run.withSuccessHandler(resp).withFailureHandler(function(e){$("out").textContent="ERRO: "+e.message;$("ok").disabled=false}).apiCriarPrevia(v)}</script>';
  mostrarHtml_(h, 'Adicionar prévia', 520, 560);
}

/* ============================================================ HORÁRIO DA PARADA DIÁRIA */
var PARADA_ALERTA_ = '⚠';

function textoParada_(h, m) { return 'PARADA DIÁRIA: ' + h + 'h' + (m ? ('0' + m).slice(-2) : ''); }

function lerParada_(txt) { /* "PARADA DIÁRIA: 7h30 ⚠" -> {h, m} */
  var x = /(\d{1,2})\s*h\s*(\d{2})?/i.exec(String(txt));
  return x ? { h: Number(x[1]), m: x[2] ? Number(x[2]) : 0 } : null;
}

/** grava o horário na linha 4 da coluna col (1-based); fora do normal, acrescenta ⚠ (vermelho na escala preta, amarelo na vermelha) */
function gravarParada_(sh, col, h, m, verm) {
  var cel = sh.getRange(4, col), base = cel.getTextStyle(), normal = verm ? 7 : 8, fora = !(h === normal && !m);
  var tx = textoParada_(h, m) + (fora ? ' ' + PARADA_ALERTA_ : '');
  var b = SpreadsheetApp.newRichTextValue().setText(tx).setTextStyle(0, tx.length, base);
  if (fora) b.setTextStyle(tx.length - 1, tx.length, base.copy().setForegroundColor(verm ? '#ffff00' : '#cc0000').setBold(false).build());
  cel.setRichTextValue(b.build());
  return { fora: fora, texto: tx };
}

function previasEditaveis_() { /* semana atual ou posteriores, nunca anteriores */
  var hoje = new Date(), h0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()), out = [];
  abasPrevia_().forEach(function (sh) {
    if (sh.isSheetHidden() || /Modelo/i.test(sh.getName())) return;
    var v = sh.getRange('C2').getValue();
    if (!(v instanceof Date)) return;
    var ini = new Date(v.getFullYear(), v.getMonth(), v.getDate()), fim = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 6);
    if (fim < h0) return;
    out.push({ nome: sh.getName(), ini: ini.getTime(), rotulo: rotuloSemana_(ini), atual: ini <= h0 && h0 <= fim });
  });
  out.sort(function (a, b) { return a.ini - b.ini; });
  return out;
}

function apiParadaPrevias() { return previasEditaveis_(); }

function apiParadaDias(nome) {
  var sh = ss_().getSheetByName(nome);
  if (!sh) throw new Error('Aba "' + nome + '" não encontrada.');
  var datas = datasPrevia_(sh), bg = sh.getRange(2, 3, 1, 7).getBackgrounds()[0], tx = sh.getRange(4, 3, 1, 7).getValues()[0];
  return datas.map(function (d, i) {
    var verm = String(bg[i]).toLowerCase() === PREVIA_COR.CAB_VERMELHO, p = lerParada_(tx[i]) || { h: verm ? 7 : 8, m: 0 };
    return { col: 3 + i, d: ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2), sem: CFG.DIAS[d.getDay()], verm: verm,
      h: p.h, m: p.m, padrao: verm ? '07:00' : '08:00', atual: ('0' + p.h).slice(-2) + ':' + ('0' + p.m).slice(-2) };
  });
}

/** itens: [{col, h, m}] */
function apiDefinirParada(nome, itens) {
  var sh = ss_().getSheetByName(nome);
  if (!sh) throw new Error('Aba "' + nome + '" não encontrada.');
  if (!previasEditaveis_().some(function (x) { return x.nome === nome; })) throw new Error('Só é possível alterar a prévia da semana atual ou de semanas posteriores.');
  if (!itens || !itens.length) throw new Error('Marque ao menos um dia.');
  var dias = apiParadaDias(nome), rel = [];
  itens.forEach(function (it) {
    var h = Number(it.h), m = Number(it.m) || 0;
    if (isNaN(h) || h < 0 || h > 23 || m < 0 || m > 59) throw new Error('Horário inválido.');
    var dia = dias.filter(function (x) { return x.col === Number(it.col); })[0];
    if (!dia) return;
    var r = gravarParada_(sh, dia.col, h, m, dia.verm);
    rel.push({ d: dia.d, sem: dia.sem, verm: dia.verm, antes: textoParada_(dia.h, dia.m).replace('PARADA DIÁRIA: ', ''), depois: textoParada_(h, m).replace('PARADA DIÁRIA: ', ''), fora: r.fora });
  });
  SpreadsheetApp.flush();
  return { nome: nome, itens: rel };
}

function mnuDefinirParada() {
  var h = '<style>.ban{border-radius:10px;padding:8px 12px;margin:4px 0 8px}.okb{background:#e6f4ea;color:#137333}.inf{background:#e8f0fe;color:#174ea6}' +
    '.lar{display:inline-block;width:76px;box-sizing:border-box;text-align:center;border-radius:10px;background:#5f6368;color:#fff;font-weight:600;padding:0 8px;font-size:12px}.lar.vm{background:#cc0000}' +
    '.sec{font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#5f6368;margin:12px 0 4px}.sub{color:#5f6368;margin:-2px 0 10px}.stk{position:sticky;bottom:0;background:#fff;padding:6px 0 2px;margin-top:6px}' +
    '.dia{display:flex;align-items:center;gap:10px;border-bottom:1px solid #f1f3f4;padding:6px 2px}.dia:last-child{border:0}.dia input[type=checkbox]{accent-color:#1a73e8;width:15px;height:15px}.dia .n{width:84px;font-weight:600}.dia .at{width:78px;color:#80868b;font-size:12px}' +
    '.al{font-weight:700;font-size:15px}.al.pr{color:#cc0000}.al.vm{color:#ffff00;background:#cc0000;border-radius:6px;padding:0 4px}.pd{color:#1a73e8;cursor:pointer;font-size:12px}</style>' +
    '<h3 style="margin-top:0">Definir horário da parada diária</h3>' +
    '<p class="sub">Escolha a prévia (semana atual ou posterior) e os dias a alterar.</p>' +
    '<div class="sec">Prévia</div>' +
    '<div class="bar"><select id="pv" onchange="dias()" style="min-width:260px"></select></div>' +
    '<div class="sec">Dias <span class="mu" id="nsel"></span></div>' +
    '<div id="dias" class="lista" style="max-height:290px">Carregando…</div>' +
    '<details><summary>Como funciona</summary><ul>' +
    '<li>Horário normal: <b>8h</b> na escala preta e <b>7h</b> na vermelha. O link “padrão” devolve o horário normal.</li>' +
    '<li>Fora do normal, aparece <b class="al pr">⚠</b> (vermelho) ao lado, na escala preta, e <b class="al vm">⚠</b> (amarelo) na escala vermelha.</li>' +
    '<li>Só a linha “PARADA DIÁRIA” do cabeçalho da semana é alterada.</li></ul></details>' +
    '<div class="stk" id="acoes"><button class="p" id="ok" onclick="aplicar()">Aplicar</button><button onclick="google.script.host.close()">Cancelar</button></div>' +
    '<div id="out" style="margin-top:8px"></div>' +
    '<script>function $(i){return document.getElementById(i)}function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;")}var D=[];' +
    'function falha(e){$("out").className="erro";$("out").textContent="ERRO: "+(e&&e.message?e.message:e)}' +
    'google.script.run.withSuccessHandler(function(l){if(!l.length){$("dias").textContent="Nenhuma prévia da semana atual ou posterior.";$("ok").disabled=true;return}var h="";l.forEach(function(p){h+="<option value=\\""+esc(p.nome)+"\\">"+esc(p.nome)+(p.atual?" (atual)":"")+"</option>"});$("pv").innerHTML=h;dias()}).withFailureHandler(falha).apiParadaPrevias();' +
    'function cont(){var n=0;D.forEach(function(x,i){if($("c"+i).checked)n++});$("nsel").textContent=n?"— "+n+" selecionado(s)":""}' +
    'function dias(){$("dias").textContent="Carregando…";google.script.run.withSuccessHandler(function(r){D=r;var h="";r.forEach(function(x,i){' +
    'h+="<div class=dia><input type=checkbox id=c"+i+" onchange=\\"$(\'t\'+"+i+").disabled=!this.checked;cont()\\"><span class=n>"+x.d+" "+x.sem+"</span><span class=\\"lar"+(x.verm?" vm":"")+"\\">"+(x.verm?"vermelha":"preta")+"</span><span class=at>atual "+x.atual+"</span>"+' +
    '"<input type=time id=t"+i+" value="+x.atual+" disabled><span class=pd onclick=\\"$(\'t"+i+"\').value=\'"+x.padrao+"\'\\">padrão ("+x.padrao+")</span></div>"});$("dias").innerHTML=h;cont()}).withFailureHandler(falha).apiParadaDias($("pv").value)}' +
    'function aplicar(){var it=[];D.forEach(function(x,i){if($("c"+i).checked){var v=$("t"+i).value.split(":");it.push({col:x.col,h:v[0],m:v[1]})}});if(!it.length){falha("Marque ao menos um dia.");return}' +
    '$("ok").disabled=true;$("out").className="";$("out").textContent="Aplicando…";google.script.run.withSuccessHandler(resp).withFailureHandler(function(e){$("ok").disabled=false;falha(e)}).apiDefinirParada($("pv").value,it)}' +
    'function resp(r){var fo=r.itens.filter(function(x){return x.fora}).length,h="";document.querySelectorAll(".sec,.sub,.bar,details,#dias,#acoes").forEach(function(e){e.style.display="none"});' +
    'h+="<div class=\\"ban okb\\"><b>✅ Horário definido</b><br><span class=mu>"+esc(r.nome)+"</span></div>";' +
    'h+="<div class=cards><div class=card><b>"+r.itens.length+"</b><span>dia(s) alterado(s)</span></div><div class=\\"card"+(fo?" bad":"")+"\\"><b>"+fo+"</b><span>fora do horário normal (⚠)</span></div></div>";' +
    'h+="<table><tr><th>Dia</th><th>Escala</th><th>Antes</th><th>Agora</th></tr>";' +
    'r.itens.forEach(function(x){h+="<tr><td class=num>"+x.d+" <span class=mu>"+x.sem+"</span></td><td><span class=\\"lar"+(x.verm?" vm":"")+"\\">"+(x.verm?"vermelha":"preta")+"</span></td><td class=mu>"+x.antes+"</td><td><b>"+x.depois+"</b>"+(x.fora?" <span class=\\"al "+(x.verm?"vm":"pr")+"\\">⚠</span>":"")+"</td></tr>"});' +
    '$("out").className="";$("out").innerHTML=h+"</table><button class=p onclick=\\"google.script.host.close()\\">Concluir</button>"}</script>';
  mostrarHtml_(h, 'Definir horário da parada diária', 540, 640);
}

/* ============================================================ GATILHO DE CRIAÇÃO AUTOMÁTICA DA PRÉVIA */
var DIAS_GAT_ = [['SUNDAY', 'Domingo'], ['MONDAY', 'Segunda-feira'], ['TUESDAY', 'Terça-feira'], ['WEDNESDAY', 'Quarta-feira'], ['THURSDAY', 'Quinta-feira'], ['FRIDAY', 'Sexta-feira'], ['SATURDAY', 'Sábado']];

function cfgGatPrevia_() { return JSON.parse(PropertiesService.getDocumentProperties().getProperty('GATILHO_PREVIA') || 'null'); }

function removerGatPrevia_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'gatilhoCriarPrevia') ScriptApp.deleteTrigger(t); });
}

function instalarGatPrevia_(cfg) {
  removerGatPrevia_();
  ScriptApp.newTrigger('gatilhoCriarPrevia').timeBased().onWeekDay(ScriptApp.WeekDay[DIAS_GAT_[cfg.dow][0]]).atHour(cfg.hora).create();
}

/** roda sozinho: cria a prévia da semana seguinte à última existente (sem avisos; o resultado aparece como nova aba) */
function gatilhoCriarPrevia() {
  var props = PropertiesService.getDocumentProperties(), cfg = cfgGatPrevia_();
  if (!cfg || !cfg.ativo) return;
  var texto;
  try {
    var ult = null, hoje = new Date(), h0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    abasPrevia_().forEach(function (sh) {
      if (sh.isSheetHidden() || /Modelo/i.test(sh.getName())) return;
      var v = sh.getRange('C2').getValue();
      if (v instanceof Date && (!ult || v > ult)) ult = new Date(v.getFullYear(), v.getMonth(), v.getDate());
    });
    var ini;
    if (ult) ini = new Date(ult.getFullYear(), ult.getMonth(), ult.getDate() + 7);
    else { ini = new Date(h0); ini.setDate(ini.getDate() - ((ini.getDay() + 4) % 7)); } /* sem prévias: a quarta-feira desta semana */
    if (ss_().getSheetByName(nomePrevia_(ini))) texto = 'já existia: ' + nomePrevia_(ini);
    else texto = 'criada: ' + criarPrevia_(ini).nome;
  } catch (e) { texto = 'ERRO: ' + e.message; }
  cfg.ultima = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm') + ' — ' + texto;
  props.setProperty('GATILHO_PREVIA', JSON.stringify(cfg));
}

function apiGatPrevia() { return cfgGatPrevia_(); }

function apiSalvarGatPrevia(dow, hora) {
  dow = Number(dow); hora = Number(hora);
  if (isNaN(dow) || dow < 0 || dow > 6 || isNaN(hora) || hora < 0 || hora > 23) throw new Error('Dia ou horário inválido.');
  var cfg = { ativo: true, dow: dow, hora: hora, ultima: (cfgGatPrevia_() || {}).ultima || '' };
  instalarGatPrevia_(cfg);
  PropertiesService.getDocumentProperties().setProperty('GATILHO_PREVIA', JSON.stringify(cfg));
  return cfg;
}

function apiAtivarGatPrevia(ativo) {
  var cfg = cfgGatPrevia_();
  if (!cfg) throw new Error('Defina o dia e o horário antes.');
  cfg.ativo = !!ativo;
  if (cfg.ativo) instalarGatPrevia_(cfg); else removerGatPrevia_();
  PropertiesService.getDocumentProperties().setProperty('GATILHO_PREVIA', JSON.stringify(cfg));
  return cfg;
}

function mnuGatilhoPrevia() {
  var abrev = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  var chips = DIAS_GAT_.map(function (d, i) { return '<label class="chip"><input type="radio" name="dow" value="' + i + '"' + (i === 1 ? ' checked' : '') + '>' + abrev[i] + '</label>'; }).join('');
  var horas = ''; for (var i = 0; i < 24; i++) horas += '<option value="' + i + '"' + (i === 5 ? ' selected' : '') + '>' + ('0' + i).slice(-2) + ':00</option>';
  var h = '<style>.ban{border-radius:10px;padding:8px 12px;margin:4px 0 8px}.okb{background:#e6f4ea;color:#137333}.offb{background:#fce8e6;color:#b00020}.inf{background:#e8f0fe;color:#174ea6}' +
    '.sec{font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#5f6368;margin:12px 0 4px}.sub{color:#5f6368;margin:-2px 0 10px}.stk{position:sticky;bottom:0;background:#fff;padding:6px 0 2px;margin-top:6px}</style>' +
    '<h3 style="margin-top:0">Gatilho de criação automática da prévia</h3>' +
    '<p class="sub">No dia e horário escolhidos, o módulo cria sozinho a prévia da semana seguinte à última prévia existente.</p>' +
    '<div id="st"><div class="ban inf">Carregando…</div></div>' +
    '<div class="sec">Quando</div>' +
    '<div class="bar">' + chips + '</div>' +
    '<div class="bar"><b class="lb" style="min-width:0">Horário</b><select id="hora">' + horas + '</select></div>' +
    '<details><summary>Como funciona</summary><ul>' +
    '<li>Cria a prévia (quarta a terça) depois da de maior data; se essa semana já existir, não cria outra.</li>' +
    '<li>Sem nenhuma prévia, cria a da semana atual.</li>' +
    '<li>Não envia aviso: a nova aba aparece na planilha. Se algo falhar, o motivo fica em “Última execução”.</li></ul></details>' +
    '<div class="stk"><button class="p" onclick="salvar()">Salvar e ativar</button><span id="bt"></span><button onclick="google.script.host.close()">Fechar</button></div>' +
    '<div id="out" style="margin-top:6px"></div>' +
    '<script>function $(i){return document.getElementById(i)}function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;")}var D=' + JSON.stringify(DIAS_GAT_.map(function (d) { return d[1]; })) + ';' +
    'function fal(e){$("out").className="erro";$("out").textContent="ERRO: "+(e&&e.message?e.message:e)}' +
    'function pinta(c){if(!c){$("st").innerHTML="<div class=\\"ban offb\\"><b>● Nenhum gatilho definido</b><br><span class=mu>Escolha o dia e o horário abaixo e clique em Salvar e ativar.</span></div>";$("bt").innerHTML="";return}' +
    'document.querySelector("input[name=dow][value=\\""+c.dow+"\\"]").checked=true;$("hora").value=c.hora;var hh=("0"+c.hora).slice(-2)+":00",u=c.ultima||"";' +
    'var x="<div class=\\"ban "+(c.ativo?"okb":"offb")+"\\"><b>"+(c.ativo?"● Ativo":"● Desativado")+"</b><br><span class=mu>Todo(a) "+esc(D[c.dow].toLowerCase())+", às "+hh+"</span></div>";' +
    'x+="<div class=cards><div class=card><b>"+esc(D[c.dow].split("-")[0])+"</b><span>dia da semana</span></div><div class=card><b>"+hh+"</b><span>horário</span></div><div class=card><b>"+(c.ativo?"Ligado":"Pausado")+"</b><span>situação</span></div></div>";' +
    'x+=u?"<table><tr><th>Última execução</th></tr><tr><td class=mu>"+esc(u)+"</td></tr></table>":"<p class=mu>Ainda não executou.</p>";$("st").innerHTML=x;' +
    '$("bt").innerHTML="<button onclick=\\"ativar("+(c.ativo?"false":"true")+")\\">"+(c.ativo?"Desativar":"Ativar")+"</button>"}' +
    'google.script.run.withSuccessHandler(pinta).withFailureHandler(fal).apiGatPrevia();' +
    'function salvar(){$("out").textContent="";google.script.run.withSuccessHandler(pinta).withFailureHandler(fal).apiSalvarGatPrevia(document.querySelector("input[name=dow]:checked").value,$("hora").value)}' +
    'function ativar(v){$("out").textContent="";google.script.run.withSuccessHandler(pinta).withFailureHandler(fal).apiAtivarGatPrevia(v)}</script>';
  mostrarHtml_(h, 'Gatilho da prévia', 500, 560);
}

/** linha "SUPERVISOR DE PRAIA AO IMBUHY" acima de PERMANÊNCIA PNR BRB: o militar do bloco da aba Cndt e Praia nos dias de serviço do 21º GAC (laranja na linha-resumo da aba Grad), PENDENTE se faltar militar e X nos demais.
 * Cria a linha se ainda não existir; sempre refaz as fórmulas. */
function garantirLinhaImbuhy_(sh) {
  var lr = sh.getLastRow(), v = sh.getRange(1, 1, lr, 2).getValues(), rPnr = 0, rImb = 0;
  for (var r = 0; r < lr; r++) {
    var a = semAcento_(String(v[r][0] || v[r][1] || '')).replace(/\s+/g, ' ').trim();
    if (!rPnr && /^PERMANENCIA PNR/.test(a)) rPnr = r + 1;
    if (!rImb && (a === IMBUHY_ROTULO_ || a === IMBUHY_ROTULO_ANTIGO_)) { rImb = r + 1; if (a !== IMBUHY_ROTULO_) sh.getRange(rImb, 1).setValue(IMBUHY_ROTULO_); }
  }
  if (!rImb) {
    if (!rPnr) return false; /* prévia sem a linha de permanência: não há onde ancorar */
    sh.insertRowBefore(rPnr);
    rImb = rPnr;
    sh.getRange(rImb, 1, 1, 9).clearContent();
    sh.getRange(rImb, 1).setValue(IMBUHY_ROTULO_);
  }
  for (var c = 0; c < 7; c++) {
    var L = colLetra_(2 + c);
    var f = '=IFERROR(INDEX($BI$2:$BI$8,MATCH(' + L + '$2,$BG$2:$BG$8,0)),"X")';
    sh.getRange(rImb, 3 + c).setFormula(localizarFormula_(f));
  }
  return true;
}

/** SENTINELA (DESARMADO): uma linha por militar do dia (a linha do rótulo e as linhas em branco logo abaixo, até 4). A quantidade por dia vem da aba Grad do mês
 *  (bloco "SD GD QG AD/1 DESARMADO": 3 em dezembro, 1 em janeiro; sem o bloco, o 4º do "SD GD QG AD/1"); linhas além da quantidade do dia ficam X, e faltando militar fica PENDENTE.
 *  Dia a dia (a semana pode atravessar a virada do mês), então a prévia acompanha sem intervenção. */
function garantirSentinelaDesarmado_(sh) {
  var lr = sh.getLastRow(), v = sh.getRange(1, 1, lr, 2).getValues(), r = 0;
  for (var i = 0; i < lr; i++) if (/^SENTINELA\s*\(DESARMADO\)/.test(semAcento_(String(v[i][1] || '')).replace(/\s+/g, ' ').trim())) { r = i + 1; break; }
  if (!r) return false;
  var linhas = [r], cols = ['BU', 'BV', 'BW', 'BX'];
  for (var q = r; q < lr && linhas.length < 4; q++) { /* q = índice 0-based da linha seguinte */
    if (String(v[q][0] || '').trim() || String(v[q][1] || '').trim()) break; /* linhas sem rótulo logo abaixo (célula do rótulo mesclada) pertencem à sentinela desarmado, mesmo com texto fixo nos dias */
    linhas.push(q + 1);
  }
  linhas.forEach(function (lin, k) {
    for (var c = 0; c < 7; c++) {
      var L = colLetra_(2 + c);
      var f = '=IFERROR(LET(d,' + L + '$2,i,MATCH(d,$BS$2:$BS$8,0),lar,INDEX($O$2:$O$8,MATCH(d,$L$2:$L$8,0)),req,INDEX($BT$2:$BT$8,i),nm,INDEX($' + cols[k] + '$2:$' + cols[k] + '$8,i),' +
        'IF(NOT(lar),"X",IF(nm<>"",nm,IF(' + (k + 1) + '<=req,"PENDENTE","X")))),"PENDENTE")';
      sh.getRange(lin, 3 + c).setFormula(localizarFormula_(f));
    }
  });
  return true;
}
