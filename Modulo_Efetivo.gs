/**
 * MÓDULO BRIGADA 1.0 — Modulo_Efetivo.gs
 * Linha de confirmação do efetivo logo abaixo de cada escala (bloco) das abas "<Mês> Grad" e "<Mês> Cndt e Praia":
 * em cada dia mostra "previsto/escalado" (ex.: 1/1); nos dias em que a escala não existe, "-".
 *  - ESCALADO é FÓRMULA (=COUNTIF(dia do bloco; 0)): reage na hora a qualquer "0" lançado ou retirado, sem script;
 *  - o PREVISTO e os dias em que a escala existe vêm da estrutura do bloco e ficam gravados dentro da fórmula (o script só os refaz quando mudam):
 *    vagas do título ("2 CB DIA"); sem número, a quantidade mais comum de "0" por dia no mês; escalas do QG AD/1: "-" nos dias que não são do 21º GAC;
 *  - a cor (falta = laranja em negrito, sobra = vermelho em negrito) é formatação condicional, também ao vivo.
 * Limite da fórmula: ela não enxerga cor, então um "0" VERDE (serviço em outra escala) também é contado.
 * Só escreve na primeira linha em branco abaixo do bloco (ou numa linha que ela mesma já preencheu).
 * Depende de Codigo.gs, Modulo_Previa.gs e Modulo_PreviaExt.gs.
 */

var EF_RX_ = /^(\d+\/\d+|-|X)$/;

function efSemEspaco_(f) { return String(f || '').replace(/;/g, ',').replace(/\s+/g, '').toUpperCase(); }

function efetivoBlocos_(avisos) {
  var hoje = new Date(), meses = [[hoje.getFullYear(), hoje.getMonth()], [hoje.getFullYear() + (hoje.getMonth() === 11 ? 1 : 0), (hoje.getMonth() + 1) % 12]], escritas = 0;
  meses.forEach(function (ma) {
    [CFG.TIPO_GRAD, CFG.TIPO_CNDT].forEach(function (tipo) {
      var ano = ma[0], mes = ma[1], sh = ss_().getSheetByName(CFG.MESES[mes] + ' ' + tipo);
      if (!sh) return;
      var A;
      try { A = carregarAbaPrevia_({ abas: {} }, new Date(ano, mes, 1), tipo); } catch (e) { avisos.push(sh.getName() + ': ' + e.message); return; }
      if (!A) return;
      var wr = envolverAba_(sh), k = A.k || 0, linhasCF = [], colA = desembrulhar_(sh).getRange(1, 1, A.vals.length, 1).getValues();
      A.blocos.forEach(function (B) {
        try {
          var ult = B.rows[B.rows.length - 1].r, lin = ult + 1; /* índices 0-based: último militar e linha logo abaixo */
          if (lin >= A.vals.length) return;
          var meu = false, livre = true, nOk = 0, d;
          for (var j = 0; j < A.vals[lin].length; j++) {
            var cel = String(A.vals[lin][j]).trim(), fm = String((A.forms[lin] || [])[j] || '');
            if (cel === '' && fm === '') continue;
            if (j >= colDia_(1) && j < colDia_(1) + A.nDias && (EF_RX_.test(cel) || /COUNTIF/i.test(fm))) { nOk++; continue; } /* o que a rotina já escreveu (texto da versão antiga ou fórmula) */
            livre = false; break;
          }
          meu = nOk > 0;
          if (!livre) return;
          var qg = B.kind === 'qg', vd = {}, cont = {}, freq = {}, prev = 1, melhor = 0;
          try { vd = vagasDiaBloco_(A, B) || {}; } catch (e) { vd = {}; }
          for (d = 1; d <= A.nDias; d++) {
            cont[d] = zerosValidos_(A, B, d).length;
            if (cont[d] > 0 && (!qg || (B.gac && B.gac[d]))) freq[cont[d]] = (freq[cont[d]] || 0) + 1;
          }
          Object.keys(freq).forEach(function (q) { if (freq[q] > melhor || (freq[q] === melhor && Number(q) > prev)) { melhor = freq[q]; prev = Number(q); } });
          var r1 = B.rows[0].r + 1, r2 = ult + 1, desejadas = [], reais = [], precisa = !meu;
          for (d = 1; d <= A.nDias; d++) {
            var p = vd[d] != null ? Number(vd[d]) : prev, existe = !(qg && !(B.gac && B.gac[d]));
            function montar(letra) {
              var rng = letra + '$' + r1 + ':' + letra + '$' + r2, cnt = 'COUNTIF(' + rng + ',0)';
              return existe ? '="' + p + '/"&' + cnt : '=IF(' + cnt + '=0,"-","0/"&' + cnt + ')';
            }
            desejadas.push(montar(colLetra_(colDia_(d)))); /* letras do layout padrão: o envoltório soma as colunas extras (DISP) */
            reais.push(montar(colLetra_(colDia_(d) + k)));
            if (!precisa && efSemEspaco_((A.forms[lin] || [])[colDia_(d)]) !== efSemEspaco_(reais[d - 1])) precisa = true;
          }
          var rg = wr.getRange(lin + 1, colDia_(1) + 1, 1, A.nDias);
          if (String(colA[lin][0]).trim() === 'EFETIVO PREV./ESC.') { desembrulhar_(sh).getRange(lin + 1, 1).clearContent().setFontStyle('normal'); escritas++; } /* rótulo das versões antigas */
          if (precisa) {
            rg.clearFormat();
            rg.setFormulas([desejadas.map(function (f) { return localizarFormula_(f); })]);
            efEstilo_(rg);
            escritas++;
          } else {
            var c1 = rg.getCell(1, 1);
            if (c1.getFontFamily() !== 'Calibri' || Number(c1.getFontSize()) !== 10) { efEstilo_(rg); escritas++; }
          }
          linhasCF.push([lin + 1, colDia_(1) + 1 + k]);
        } catch (e) { avisos.push(sh.getName() + ' / ' + B.titulo + ': ' + e.message); }
      });
      try { efFormatacaoCondicional_(sh, A, linhasCF); } catch (e) { avisos.push(sh.getName() + ' (cores do efetivo): ' + e.message); }
    });
  });
  return escritas;
}

function efEstilo_(rg) {
  rg.setHorizontalAlignment('center');
  rg.setFontFamily('Calibri');
  rg.setFontSize(10);
  rg.setFontColor('#434343');
}

/** cor ao vivo: previsto > escalado = laranja em negrito; escalado > previsto = vermelho em negrito */
function efFormatacaoCondicional_(sh, A, linhas) {
  var props = PropertiesService.getDocumentProperties(), chave = 'EF_CF_' + sh.getSheetId(), sig = JSON.stringify(linhas) + '|' + A.nDias;
  if (props.getProperty(chave) === sig) return;
  var regras = sh.getConditionalFormatRules().filter(function (r) {
    var c = r.getBooleanCondition();
    return !(c && c.getCriteriaType() === SpreadsheetApp.BooleanCriteria.CUSTOM_FORMULA && /FIND\("\/"|FIND\("\/"/i.test(String(c.getCriteriaValues()[0]).replace(/;/g, ',')) && /LEFT\(/i.test(String(c.getCriteriaValues()[0])));
  });
  linhas.forEach(function (x) {
    var rg = sh.getRange(x[0], x[1], 1, A.nDias), a1 = rg.getCell(1, 1).getA1Notation();
    [['>', '#ff9900'], ['<', '#c5221f']].forEach(function (cf) {
      var f = '=AND(ISNUMBER(FIND("/",' + a1 + ')),VALUE(LEFT(' + a1 + ',FIND("/",' + a1 + ')-1))' + cf[0] + 'VALUE(MID(' + a1 + ',FIND("/",' + a1 + ')+1,9)))';
      regras.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(localizarFormula_(f)).setFontColor(cf[1]).setBold(true).setRanges([rg]).build());
    });
  });
  sh.setConditionalFormatRules(regras);
  props.setProperty(chave, sig);
}
