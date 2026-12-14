// The signed Independent Contractor Agreement as a PDF (built in the browser; jsPDF loads on demand).
// Same wording as the page (shared/legal.ts) with the instructor's details, the commission at signing
// and the electronic signature record at the end.
import { AGREEMENT_TITLE, COMPANY, agreementBlocks, type AgreementRecord } from '@shared/legal';

export async function downloadSignedAgreement(rec: AgreementRecord, instructorName: string) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 56;
  let y = 64;
  const room = (h: number) => { if (y + h > H - 56) { pdf.addPage(); y = 56; } };
  const para = (text: string, indent = 0, size = 10, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(25);
    const lines = pdf.splitTextToSize(text, W - 2 * M - indent) as string[];
    for (const l of lines) { room(size + 4); pdf.text(l, M + indent, y); y += size + 4; }
  };

  pdf.setFont('helvetica', 'bold').setFontSize(15).setTextColor(20).text(AGREEMENT_TITLE.toUpperCase(), W / 2, y, { align: 'center' });
  y += 28;
  const blocks = agreementBlocks({ day: rec.day, month: rec.month, contractorName: rec.contractorName, contractorAddress: rec.contractorAddress, commission: rec.commission });
  for (const b of blocks) {
    if (b.kind === 'h') { y += 8; para(b.text, 0, 10.5, true); y += 2; }
    else if (b.kind === 'p') { para(b.text); y += 4; }
    else if (b.kind === 'li') { para(b.text, 16); y += 2; }
    else { para(b.text, 40); y += 1; }
  }

  y += 16;
  room(200);
  pdf.setDrawColor(200).line(M, y, W - M, y);
  y += 22;
  para(COMPANY.agreementName, 0, 10, true);
  para('By: ______________________________        Its: ______________________________ [title or position]');
  y += 14;
  para(`${rec.contractorName}`, 0, 10, true);
  para(`Signed electronically by ${rec.signatureName}${rec.signerTitle ? ` (${rec.signerTitle})` : ''} on ${new Date(rec.signedAt).toLocaleString('en-AU', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Australia/Sydney' })} (Sydney time).`);
  y += 10;
  pdf.setFontSize(8.5).setTextColor(110);
  para('Electronic signature record', 0, 9, true);
  for (const l of [
    `Instructor account: ${instructorName}${rec.email ? ` (${rec.email})` : ''}`,
    `ABN: ${rec.abn ? rec.abn.replace(/(\d{2})(\d{3})(\d{3})(\d{3})/, '$1 $2 $3 $4') : 'Not quoted. The instructor will give Safe Learners the ATO declaration for not quoting an ABN (clause 5(a)(ii)).'}`,
    `Commission at signing (clause 2(b)): ${rec.commission}`,
    `Agreement version: ${rec.version} · Signed from IP address ${rec.ip ?? 'unknown'}`,
    'The parties agree that electronic signatures are as effective as originals (see the end of the agreement).',
  ]) para(l, 0, 8.5);
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(140).text(`${AGREEMENT_TITLE} · ${rec.contractorName} · page ${i} of ${pages}`, W / 2, H - 28, { align: 'center' });
  }
  pdf.save(`Independent_Contractor_Agreement_${instructorName.replace(/[^A-Za-z0-9]+/g, '_')}_${rec.version}.pdf`);
}
