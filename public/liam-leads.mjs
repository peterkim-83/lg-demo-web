const windowDisplayNotes = 'A high-brightness window-facing display helps people read the screen from outside in bright sunlight. One example is LG’s 55XS4P, which has a typical brightness of 4,000 nits and is designed for window-facing environments. Specific thermal limits, certifications, and noise settings depend on the installation conditions.';
const examples = [
  ['쇼윈도 디스플레이 · 일반 문의', 'James', 'LG Australia website', "I'm looking at displays for our shop window.", windowDisplayNotes],
  ['쇼윈도 디스플레이 · 오후 햇빛', 'James', 'LG Australia website', 'Which display would work in a shop window that gets afternoon sun?', windowDisplayNotes],
  ['디지털 사이니지 · 자료만 요청', 'James', '', 'Could I just have a brochure on digital signage to look through?'],
  ['쇼윈도 디스플레이 · 콜백 요청', 'James', 'LG Australia website', 'Could a specialist call me about a display for our shop window? Friday morning works best.'],
  ['디지털 사이니지 · 유입 경로 미상', '', '', "I'm interested in digital signage."],
];

export function initLeadForm(form) {
  const { preset, customerName, leadSource, enquiry, advisorNotes } = form.elements;
  const drafts = new Map();
  let selected = 1;
  examples.forEach(([label], index) => preset.add(new Option(label, String(index))));
  preset.value = String(selected);
  function read() {
    return { customerName: customerName.value, leadSource: leadSource.value, enquiry: enquiry.value, advisorNotes: advisorNotes.value };
  }
  function fill(index) {
    const [, name, source, text, notes = ''] = examples[index];
    const values = drafts.get(index) ?? { customerName: name, leadSource: source, enquiry: text, advisorNotes: notes };
    for (const [field, value] of Object.entries(values)) form.elements[field].value = value;
    enquiry.setCustomValidity('');
  }
  preset.addEventListener('change', () => {
    drafts.set(selected, read());
    selected = Number(preset.value);
    fill(selected);
  });
  enquiry.addEventListener('input', () => enquiry.setCustomValidity(''));
  fill(selected);
  return () => {
    enquiry.setCustomValidity(enquiry.value.trim() ? '' : '고객의 문의 원문을 입력하세요.');
    if (!form.reportValidity()) return null;
    return Object.fromEntries(Object.entries(read()).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
  };
}
