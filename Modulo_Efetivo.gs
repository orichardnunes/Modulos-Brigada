/**
 * MÓDULO BRIGADA 1.0 — Modulo_Efetivo.gs
 * Linha de confirmação do efetivo logo abaixo de cada escala (bloco) das abas "<Mês> Grad" e "<Mês> Cndt e Praia":
 * em cada dia mostra "previsto/escalado" (ex.: 1/1); nos dias em que a escala não existe, "-".
 *  - escalado = "0" de serviço do dia (o "0" verde = serviço em outra escala e o "0" de afastamento não contam);
 *  - previsto = nº de vagas do título do bloco no dia ("2 CB DIA"); sem número, a quantidade mais comum de "0" por dia no mês;
 *  - escalas do QG AD/1 (cabeçalho laranja = serviço do 21º GAC): nos dias que não são do 21º GAC aparece X.
 * Só escreve na primeira linha em branco abaixo do bloco (ou numa linha que ela mesma preencheu antes: células dos dias no formato 1/1, 0/1 ou -). Roda junto com as cores da guarda.
 * Depende de Codigo.gs e Modulo_Previa.gs.
 */

var EF_FUNDO_ = '#cccccc', EF_RX_ = /^(\d+\/\d+|-|X)$/;

function efetivoBlocos_(avisos) {
  var hoje = new Date(), meses = [[hoje.getFullYear(), hoje.getMonth()], [hoje.getFullYear() + (hoje.getMonth() === 11 ? 1 : 0), (hoje.getMonth() + 1) % 12]], escritas = 0;
  meses.forEach(function (ma) {
    [CFG.TIPO_GRAD, CFG.TIPO_CNDT].forEach(function (tipo) {
      var ano = ma[0], mes = ma[1], sh = ss_().getSheetByName(CFG.MESES[mes] + ' ' + tipo);
      if (!sh) return;
      var A;
      try { A = carregarAbaPrevia_({ abas: {} }, new Date(ano, mes, 1), tipo); } catch (e) { avisos.push(sh.getName() + ': ' + e.message); return; }
      if (!A) return;
      var wr = envolverAba_(sh), colA = desembrulhar_(sh).getRange(1, 1, A.vals.length, 1).getValues();
      A.blocos.forEach(function (B) {
        try {
          var lin = B.rows[B.rows.length - 1].r + 1; /* índice (0-based) da linha logo abaixo do bloco */
          if (lin >= A.vals.length) return;
          var meu = false, livre = true, nDia = 0, nOk = 0;
          for (var j = 0; j < A.vals[lin].length; j++) {
            var cel = String(A.vals[lin][j]).trim();
            if (cel === '') continue;
            if (j >= colDia_(1) && j < colDia_(1) + A.nDias && EF_RX_.test(cel)) { nOk++; continue; } /* o que a rotina já escreveu */
            livre = false; break;
          }
          meu = nOk > 0;
          if (!livre || (!meu && String(colA[lin][0]).trim() !== '')) return;
          var qg = B.kind === 'qg', vd = {}, cont = {}, freq = {}, prev = 1, melhor = 0, d;
          try { vd = vagasDiaBloco_(A, B) || {}; } catch (e) { vd = {}; }
          for (d = 1; d <= A.nDias; d++) {
            cont[d] = zerosValidos_(A, B, d).length;
            if (cont[d] > 0 && (!qg || (B.gac && B.gac[d]))) freq[cont[d]] = (freq[cont[d]] || 0) + 1;
          }
          Object.keys(freq).forEach(function (q) { if (freq[q] > melhor || (freq[q] === melhor && Number(q) > prev)) { melhor = freq[q]; prev = Number(q); } });
          var txt = [], cor = [], pes = [];
          for (d = 1; d <= A.nDias; d++) {
            var n = cont[d], p = vd[d] != null ? Number(vd[d]) : prev, t;
            if (qg && !(B.gac && B.gac[d])) { t = n ? '0/' + n : '-'; if (n) p = 0; } /* escala do QG fora dos dias do 21º GAC */
            else t = p + '/' + n;
            txt.push(t);
            var falta = n < p, sobra = n > p;
            cor.push(falta ? '#ffff00' : sobra ? '#ff9900' : t === '-' ? '#666666' : '#434343');
            pes.push(falta || sobra ? 'bold' : 'normal');
          }
          var atual = [], mudou = !meu || String(A.bgs[lin][colDia_(1)]).toLowerCase() !== EF_FUNDO_;
          for (d = 1; d <= A.nDias; d++) { atual.push(String(A.vals[lin][colDia_(d)])); if (atual[d - 1] !== txt[d - 1]) mudou = true; }
          if (!mudou) return;
          var rg = wr.getRange(lin + 1, colDia_(1) + 1, 1, A.nDias);
          rg.setNumberFormat('@');
          rg.setValues([txt]);
          rg.setFontColors([cor]);
          rg.setFontWeights([pes]);
          rg.setHorizontalAlignment('center');
          rg.setBackground(EF_FUNDO_);
          rg.setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);
          escritas++;
        } catch (e) { avisos.push(sh.getName() + ' / ' + B.titulo + ': ' + e.message); }
      });
    });
  });
  return escritas;
}
