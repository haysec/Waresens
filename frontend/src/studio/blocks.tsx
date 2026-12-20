import { useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, BookOpen, CheckSquare, CircleDot, FileText, Film, GalleryHorizontal, HelpCircle, Layers, ListCollapse, PanelTop, Plus, Route, ToggleLeft, Trash2, Upload } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Lang } from '../types';
import type { BlockItem, BlockKind, Decision, LearningBlock, ManagedModule, ModuleDraft, Step } from '../management-types';
import { managementApi } from '../management-api';
import { SafeText } from '../SafeText';
import { InteractiveBlocks } from '../InteractiveBlocks';
import { Button, Checkbox, Field, IconButton, Input, Segmented, Select, TextArea } from '../components/ui';
import { t, tOr, i18next } from '../i18n';


// ---- Legacy form helpers, still used by pages not migrated yet (email templates, question bank). ----
export function EditorField({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="m-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
/** Fields that remain genuinely bilingual (EmailTemplate subject/body, per-language media URLs). */
export function BilingualFields({ label, fr, en, onChange, rows = 0, required = false, rich = false }: { label: string; fr: string; en: string; onChange: (lang: Lang, value: string) => void; rows?: number; required?: boolean; rich?: boolean }) {
  // These are stored French and English data fields (email templates, phishing markup), not interface text.
  const valueOf = (locale: Lang) => locale === 'fr' ? fr : en; // i18n-ignore: bilingual data fields
  return <div className="m-bilingual">{(['fr', 'en'] as Lang[]).map(locale => rows && rich
    ? <div className="m-field" key={locale}><span>{label + ' · ' + locale.toUpperCase()}</span><RichTextarea ariaLabel={label + ' · ' + locale.toUpperCase()} rows={rows} value={valueOf(locale)} required={required} onChange={value => onChange(locale, value)} /></div>
    : <EditorField key={locale} label={label + ' · ' + locale.toUpperCase()}>
      {rows ? <textarea rows={rows} value={valueOf(locale)} required={required} onChange={e => onChange(locale, e.target.value)} /> : <input value={valueOf(locale)} required={required} onChange={e => onChange(locale, e.target.value)} />}
    </EditorField>)}</div>;
}

/** Textarea with a small Markdown toolbar (bold, italic, heading, lists). */
export function RichTextarea({ value, onChange, rows, required = false, ariaLabel, id }: { value: string; onChange: (value: string) => void; rows: number; required?: boolean; ariaLabel: string; id?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  function format(kind: string) {
    const field = ref.current; if (!field) return;
    const start = field.selectionStart, end = field.selectionEnd, selection = value.slice(start, end) || 'texte / text';
    const insertion = kind === 'bold' ? '**' + selection + '**' : kind === 'italic' ? '*' + selection + '*' : kind === 'title' ? '## ' + selection
      : kind === 'ordered' ? selection.split('\n').map((line, index) => (index + 1) + '. ' + line).join('\n') : selection.split('\n').map(line => '- ' + line).join('\n');
    onChange(value.slice(0, start) + insertion + value.slice(end));
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start, start + insertion.length); });
  }
  return <div className="ce-rich"><div className="ce-rich-toolbar" role="toolbar" aria-label={i18next.t('generic.formatting')}>
    {([['bold', 'B', 'generic.bold'], ['italic', 'I', 'generic.italic'], ['title', 'H', 'generic.heading'], ['list', '•', 'generic.list'], ['ordered', '1.', 'generic.numberedList']] as const).map(([kind, label, key]) => { const title = i18next.t(key); return <button type="button" key={kind} title={title} aria-label={title} onClick={() => format(kind)}>{label}</button>; })}
  </div><textarea id={id} className="ui-control ui-input ui-textarea" aria-label={ariaLabel} ref={ref} rows={rows} value={value} required={required} onChange={e => onChange(e.target.value)} /></div>;
}

// ---- Block catalogue ----
export const BLOCK_KINDS: BlockKind[] = ['accordion', 'tabs', 'carousel', 'text', 'video', 'pdf', 'mcq_single', 'mcq_multiple', 'true_false', 'scenario', 'flashcards'];
export const blockLabel = (kind: BlockKind, lang: Lang) => tOr(lang, `studio.blockKind.${kind}`, kind);
export const blockIcons: Record<BlockKind, LucideIcon> = {
  text: BookOpen, video: Film, pdf: FileText, flashcards: Layers, accordion: ListCollapse, tabs: PanelTop, carousel: GalleryHorizontal,
  mcq_single: CircleDot, mcq_multiple: CheckSquare, true_false: ToggleLeft, scenario: Route,
};
export const questionKinds: BlockKind[] = ['mcq_single', 'mcq_multiple', 'true_false'];
const itemKinds: BlockKind[] = ['accordion', 'tabs', 'carousel'];
export const interactionKinds: BlockKind[] = ['flashcards', ...itemKinds];
const paletteGroups: { id: 'all' | 'content' | 'interactions' | 'assessment'; kinds?: BlockKind[] }[] = [
  { id: 'all' },
  { id: 'content', kinds: ['text', 'video', 'pdf'] },
  { id: 'interactions', kinds: interactionKinds },
  { id: 'assessment', kinds: ['mcq_single', 'mcq_multiple', 'true_false', 'scenario'] },
];

const uid = (prefix: string) => prefix + '_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16);
const makeItem = (): BlockItem => ({ id: uid('item'), title: '', body: '' });
const makeDecision = (is_correct: boolean): Decision => ({ id: uid('decision'), label: '', is_correct, consequence_body: '' });
const makeStep = (): Step => ({ id: uid('step'), situation_body: '', decisions: [makeDecision(true), makeDecision(false)], debrief_body: '' });

export function makeBlock(kind: BlockKind): LearningBlock {
  const block: LearningBlock = { id: uid('block'), kind, title: '' };
  if (kind === 'text' || kind === 'pdf' || questionKinds.includes(kind)) block.body = '';
  if (kind === 'video' || kind === 'pdf') block.url = '';
  if (kind === 'video') block.transcript = '';
  if (questionKinds.includes(kind)) block.explanation = '';
  if (['mcq_single', 'mcq_multiple'].includes(kind)) { block.choices = ['', '']; block.correct_answer = kind === 'mcq_multiple' ? [0] : 0; }
  if (kind === 'true_false') block.correct_answer = true;
  if (kind === 'scenario') block.steps = [makeStep()];
  if (kind === 'flashcards') block.cards = [{ id: uid('card'), front: '', back: '' }];
  if (itemKinds.includes(kind)) block.items = [makeItem(), makeItem()];
  return block;
}
/** Deep copy with fresh ids for the block and every nested item, card, step and decision. */
export function cloneBlock(block: LearningBlock): LearningBlock {
  const copy = { ...structuredClone(block), id: uid('block') };
  if (copy.items) copy.items = copy.items.map(item => ({ ...item, id: uid('item') }));
  if (copy.cards) copy.cards = copy.cards.map(card => ({ ...card, id: uid('card') }));
  if (copy.steps) copy.steps = copy.steps.map(step => ({ ...step, id: uid('step'), decisions: step.decisions.map(d => ({ ...d, id: uid('decision') })) }));
  return copy;
}
export function move<T>(list: T[], index: number, delta: number): T[] {
  const copy = [...list], target = index + delta;
  if (target < 0 || target >= list.length) return list;
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

// ---- Module drafts ----
export const supportedContentTypes = ['learning_blocks', 'phishing_sim', 'interactive_slides', 'article', 'video', 'pdf', 'simulation'];
export function newDraft(contentType = 'learning_blocks'): ModuleDraft {
  return { title: '', content_type: contentType, content: contentTemplate(contentType) };
}
export function contentTemplate(type: string): Record<string, unknown> | undefined {
  if (type === 'learning_blocks') return { type, schema_version: 2, blocks: [makeBlock('text')] };
  if (type === 'phishing_sim') return { type, email_from_fr: '', email_from_en: '', email_subject_fr: '', email_subject_en: '', body_markup_fr: 'Bonjour,\n', body_markup_en: 'Hello,\n', from_is_element: true, from_is_suspicious: true, from_explanation_fr: '', from_explanation_en: '' };
  return undefined;
}
function decodeContent(module: ManagedModule): Record<string, unknown> {
  if (module.content && typeof module.content === 'object') return structuredClone(module.content);
  try { return JSON.parse(module.article_fr || '{}') as Record<string, unknown>; } catch { return {}; }
}
export function moduleDraft(module: ManagedModule): ModuleDraft {
  const draft: ModuleDraft = { title: module.title, content_type: module.content_type, article_fr: module.article_fr || '', article_en: module.article_en || '', content_url_fr: module.content_url_fr || '', content_url_en: module.content_url_en || '' };
  if (['learning_blocks', 'phishing_sim', 'interactive_slides', 'simulation'].includes(module.content_type)) draft.content = decodeContent(module);
  return draft;
}
export function normalizePayload(draft: ModuleDraft): ModuleDraft {
  const base = { title: draft.title, content_type: draft.content_type };
  if (['learning_blocks', 'phishing_sim', 'simulation'].includes(draft.content_type)) return { ...base, content: draft.content };
  if (draft.content_type === 'article') return { ...base, article_fr: draft.article_fr || '', article_en: draft.article_en || '' };
  return { ...base, content_url_fr: draft.content_url_fr || '', content_url_en: draft.content_url_en || '', article_fr: draft.article_fr || '', article_en: draft.article_en || '' };
}
export const moduleBlocks = (module: { content?: Record<string, unknown> | null }) => (Array.isArray(module.content?.blocks) ? module.content!.blocks : []) as LearningBlock[];
export function contentTypeLabel(type: string, lang: Lang) {
  return tOr(lang, `studio.contentType.${type}`, type);
}

// ---- Editors ----
export function BlockPalette({ lang, onAdd, disabled }: { lang: Lang; onAdd: (kind: BlockKind) => void; disabled: boolean }) {
  const [group, setGroup] = useState('all');
  const visible = paletteGroups.find(item => item.id === group)?.kinds || BLOCK_KINDS;
  return <section className="ce-palette" aria-labelledby="ce-palette-title">
    <div className="ce-palette-head">
      <div><h3 id="ce-palette-title"><Plus size={16} aria-hidden="true" />{t(lang, 'studio.addABlock')}</h3>
        <p>{t(lang, 'studio.chooseTheFormatThatSuitsYour')}</p></div>
      <Segmented label={t(lang, 'studio.blockCategories')} value={group} onChange={setGroup} options={paletteGroups.map(item => ({ value: item.id, label: t(lang, `studio.paletteGroup.${item.id}`) }))} />
    </div>
    <div className="ce-palette-grid">{visible.map(kind => { const Icon = blockIcons[kind]; return <button key={kind} type="button" className="ce-palette-option" disabled={disabled}
      aria-label={blockLabel(kind, lang)} aria-describedby={'palette-help-' + kind} onClick={() => onAdd(kind)}>
      <span className="ce-block-icon"><Icon size={17} aria-hidden="true" /></span>
      <span><strong>{blockLabel(kind, lang)}</strong><small id={'palette-help-' + kind}>{t(lang, `studio.blockHint.${kind}`)}</small></span>
    </button>; })}</div>
  </section>;
}

function ItemsEditor({ block, onChange, lang }: { block: LearningBlock; onChange: (next: LearningBlock) => void; lang: Lang }) {
  const items = block.items || [], minimum = block.kind === 'accordion' ? 1 : 2;
  const itemName = t(lang, block.kind === 'tabs' ? 'studio.panelTab' : block.kind === 'carousel' ? 'studio.panelStep' : 'studio.panelSection');
  const update = (id: string, field: 'title' | 'body', value: string) => onChange({ ...block, items: items.map(item => item.id === id ? { ...item, [field]: value } : item) });
  return <div className="ce-subitems">
    <p className="ui-hint">{t(lang, 'studio.arrangePanelsInReadingOrderEach')}</p>
    {items.map((item, index) => <section className="ce-subitem" role="group" aria-label={itemName + ' ' + (index + 1)} key={item.id}>
      <div className="ce-subitem-head"><h4>{itemName} {index + 1}</h4><div className="ce-subitem-actions">
        <IconButton size="sm" icon={ArrowUp} disabled={index === 0} label={t(lang, 'studio.movePanelUp')} onClick={() => onChange({ ...block, items: move(items, index, -1) })} />
        <IconButton size="sm" icon={ArrowDown} disabled={index === items.length - 1} label={t(lang, 'studio.movePanelDown')} onClick={() => onChange({ ...block, items: move(items, index, 1) })} />
        <IconButton size="sm" icon={Trash2} className="ce-danger-icon" disabled={items.length <= minimum} label={t(lang, 'studio.deletePanel')} onClick={() => onChange({ ...block, items: items.filter(other => other.id !== item.id) })} />
      </div></div>
      <Field label={t(lang, 'studio.panelTitle')}><Input required value={item.title} onChange={e => update(item.id, 'title', e.target.value)} /></Field>
      <Field label={t(lang, 'studio.panelContent')}><RichTextarea ariaLabel={t(lang, 'studio.panelContent')} rows={4} required value={item.body} onChange={value => update(item.id, 'body', value)} /></Field>
    </section>)}
    <Button size="sm" icon={Plus} disabled={items.length >= 20} onClick={() => onChange({ ...block, items: [...items, makeItem()] })}>{t(lang, 'studio.addAPanel')}</Button>
    <p className="ui-hint">{t(lang, 'studio.panelRange', { minimum })}</p>
  </div>;
}

function StepsEditor({ block, onChange, lang }: { block: LearningBlock; onChange: (next: LearningBlock) => void; lang: Lang }) {
  const step = (block.steps || [])[0] || makeStep();
  const setStep = (next: Step) => onChange({ ...block, steps: [next] });
  const updateDecision = (id: string, patch: Partial<Decision>) => setStep({ ...step, decisions: step.decisions.map(d => d.id === id ? { ...d, ...patch } : d) });
  return <div className="ce-subitems">
    <p className="ui-hint">{t(lang, 'studio.describeTheSituationOfferDecisionsExactly')}</p>
    <Field label={t(lang, 'studio.situation')}><RichTextarea ariaLabel={t(lang, 'studio.situation')} rows={4} required value={step.situation_body} onChange={value => setStep({ ...step, situation_body: value })} /></Field>
    <div className="ce-choices"><div className="ce-choices-head"><h4>{t(lang, 'studio.possibleDecisions')}</h4><span>{t(lang, 'studio.selectTheCorrectDecision')}</span></div>
      {step.decisions.map((decision, index) => <div className="ce-subitem" key={decision.id}><div className="ce-choice-row">
        <input className="ui-control" type="radio" name={'correct-' + block.id} checked={decision.is_correct} onChange={() => setStep({ ...step, decisions: step.decisions.map(d => ({ ...d, is_correct: d.id === decision.id })) })} aria-label={t(lang, 'studio.correctDecision') + (index + 1)} />
        <Input aria-label={t(lang, 'studio.decision') + (index + 1)} value={decision.label} required onChange={e => updateDecision(decision.id, { label: e.target.value })} placeholder={t(lang, 'studio.decisionLabel')} />
        <IconButton size="sm" icon={Trash2} disabled={step.decisions.length <= 2} label={t(lang, 'studio.deleteDecision')} onClick={() => setStep({ ...step, decisions: step.decisions.filter(d => d.id !== decision.id) })} />
      </div><Field label={t(lang, 'studio.consequence')} optional={t(lang, 'studio.optional')}><TextArea rows={2} value={decision.consequence_body} onChange={e => updateDecision(decision.id, { consequence_body: e.target.value })} /></Field></div>)}
      <Button size="sm" variant="ghost" icon={Plus} disabled={step.decisions.length >= 20} onClick={() => setStep({ ...step, decisions: [...step.decisions, makeDecision(false)] })}>{t(lang, 'studio.addADecision')}</Button></div>
    <Field label={t(lang, 'studio.finalDebrief')}><RichTextarea ariaLabel={t(lang, 'studio.finalDebrief')} rows={3} value={step.debrief_body} onChange={value => setStep({ ...step, debrief_body: value })} /></Field>
  </div>;
}

export function UploadField({ value, onChange, accept, lang, onError, id }: { value: string; onChange: (url: string) => void; accept: string; lang: Lang; onError: (e: unknown) => void; id?: string }) {
  const [busy, setBusy] = useState(false);
  async function upload(file?: File) { if (!file) return; setBusy(true); try { const data = await managementApi.upload(file); onChange(data.url); } catch (e) { onError(e); } finally { setBusy(false); } }
  return <div className="ce-upload"><Input id={id} value={value} onChange={e => onChange(e.target.value)} placeholder={t(lang, 'generic.mediaUrlPlaceholder')} />
    <label className="ui-button ui-button-secondary ui-button-md"><Upload size={15} aria-hidden="true" />{busy ? t(lang, 'studio.uploading') : t(lang, 'studio.upload')}
      <input type="file" accept={accept} disabled={busy} onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
    </label></div>;
}

export function BlockEditor({ block, onChange, lang, onError }: { block: LearningBlock; onChange: (next: LearningBlock) => void; lang: Lang; onError: (e: unknown) => void }) {
  const isQuestion = questionKinds.includes(block.kind);
  const selected = Array.isArray(block.correct_answer) ? block.correct_answer : [block.correct_answer];
  function updateChoice(index: number, value: string) { const choices = [...(block.choices || [])]; choices[index] = value; onChange({ ...block, choices }); }
  function correct(index: number) { onChange({ ...block, correct_answer: block.kind === 'mcq_multiple' ? (selected.includes(index) ? selected.filter(v => v !== index) : [...selected, index]).filter((v): v is number => typeof v === 'number') : index }); }
  function removeChoice(index: number) {
    const next = { ...block, choices: block.choices?.filter((_, i) => i !== index) };
    next.correct_answer = block.kind === 'mcq_multiple' ? selected.filter((v): v is number => typeof v === 'number' && v !== index).map(v => v > index ? v - 1 : v)
      : typeof block.correct_answer === 'number' ? (block.correct_answer === index ? 0 : block.correct_answer > index ? block.correct_answer - 1 : block.correct_answer) : 0;
    onChange(next);
  }
  const bodyLabel = t(lang, isQuestion ? 'studio.questionLabel' : 'studio.contentLabel');
  return <div className="ce-block-fields">
    <Field label={t(lang, 'studio.title')}><Input required value={block.title} onChange={e => onChange({ ...block, title: e.target.value })} /></Field>
    {itemKinds.includes(block.kind) && <><Field label={t(lang, 'studio.introduction')} optional={t(lang, 'studio.optional')}><RichTextarea ariaLabel={t(lang, 'studio.introduction')} rows={2} value={block.body || ''} onChange={value => onChange({ ...block, body: value })} /></Field><ItemsEditor block={block} onChange={onChange} lang={lang} /></>}
    {block.kind === 'scenario' && <StepsEditor block={block} onChange={onChange} lang={lang} />}
    {(block.kind === 'text' || block.kind === 'pdf' || isQuestion) && <Field label={bodyLabel}><RichTextarea ariaLabel={bodyLabel} rows={4} required value={block.body || ''} onChange={value => onChange({ ...block, body: value })} /></Field>}
    {(block.kind === 'video' || block.kind === 'pdf') && <>
      <Field label={t(lang, 'studio.fileOrUrl')}><UploadField value={block.url || ''} onChange={url => onChange({ ...block, url })} accept={block.kind === 'video' ? 'video/mp4' : '.pdf,application/pdf'} lang={lang} onError={onError} /></Field>
      <Field label={t(lang, block.kind === 'video' ? 'studio.accessibleTranscript' : 'studio.accessibleSummary')}>
        <TextArea rows={3} required={block.kind === 'video'} value={block.kind === 'video' ? block.transcript || '' : block.body || ''} onChange={e => onChange({ ...block, [block.kind === 'video' ? 'transcript' : 'body']: e.target.value })} /></Field></>}
    {['mcq_single', 'mcq_multiple'].includes(block.kind) && <div className="ce-choices"><div className="ce-choices-head"><h4>{t(lang, 'studio.answerChoices')}</h4><span>{t(lang, 'studio.selectTheCorrectAnswerS')}</span></div>
      {(block.choices || []).map((choice, index) => <div className="ce-choice-row" key={index}>
        <input className="ui-control" type={block.kind === 'mcq_multiple' ? 'checkbox' : 'radio'} name={'correct-' + block.id} checked={selected.includes(index)} onChange={() => correct(index)} aria-label={t(lang, 'studio.correctAnswer') + (index + 1)} />
        <Input aria-label={t(lang, 'studio.choice') + (index + 1)} value={choice} onChange={e => updateChoice(index, e.target.value)} />
        <IconButton size="sm" icon={Trash2} disabled={(block.choices?.length || 0) <= 2} label={t(lang, 'studio.deleteChoice')} onClick={() => removeChoice(index)} /></div>)}
      <Button size="sm" variant="ghost" icon={Plus} disabled={(block.choices?.length || 0) >= 20} onClick={() => onChange({ ...block, choices: [...(block.choices || []), ''] })}>{t(lang, 'studio.addAChoice')}</Button></div>}
    {block.kind === 'true_false' && <Field label={t(lang, 'studio.correctAnswer2')}><Select value={String(block.correct_answer)} onChange={e => onChange({ ...block, correct_answer: e.target.value === 'true' })}
      options={[{ value: 'true', label: t(lang, 'studio.true') }, { value: 'false', label: t(lang, 'studio.false') }]} /></Field>}
    {isQuestion && <Field label={t(lang, 'studio.feedbackAfterSubmission')}><TextArea rows={3} value={block.explanation || ''} onChange={e => onChange({ ...block, explanation: e.target.value })} /></Field>}
    {block.kind === 'flashcards' && <div className="ce-subitems">{(block.cards || []).map((card, index) => <section className="ce-subitem" role="group" aria-label={t(lang, 'studio.card') + (index + 1)} key={card.id}>
      <div className="ce-subitem-head"><h4>{t(lang, 'studio.card2')} {index + 1}</h4><IconButton size="sm" icon={Trash2} disabled={(block.cards?.length || 0) <= 1} label={t(lang, 'studio.deleteCard')} onClick={() => onChange({ ...block, cards: block.cards?.filter((_, i) => i !== index) })} /></div>
      {(['front', 'back'] as const).map(side => <Field key={side} label={t(lang, side === 'front' ? 'studio.cardFront' : 'studio.cardBack')}><TextArea rows={2} value={card[side]} onChange={e => onChange({ ...block, cards: block.cards?.map((c, i) => i === index ? { ...c, [side]: e.target.value } : c) })} /></Field>)}</section>)}
      <Button size="sm" icon={Plus} disabled={(block.cards?.length || 0) >= 30} onClick={() => onChange({ ...block, cards: [...(block.cards || []), { id: uid('card'), front: '', back: '' }] })}>{t(lang, 'studio.addACard')}</Button></div>}
  </div>;
}

// ---- Phishing simulation (bilingual markup kept as stored) ----
type MailPiece = { text_fr: string; text_en: string; interactive: boolean; suspicious: boolean; explanation_fr: string; explanation_en: string };
export function mailPieces(content: Record<string, unknown>): MailPiece[] {
  function parse(raw: string) {
    const regex = /\[\[([^|]*)\|(suspicious|safe):([^\]]*)\]\]/g; const result: { text: string; interactive: boolean; suspicious: boolean; explanation: string }[] = []; let last = 0;
    for (const match of raw.matchAll(regex)) { result.push({ text: raw.slice(last, match.index), interactive: false, suspicious: false, explanation: '' }); result.push({ text: match[1], interactive: true, suspicious: match[2] === 'suspicious', explanation: match[3] }); last = (match.index || 0) + match[0].length; }
    result.push({ text: raw.slice(last), interactive: false, suspicious: false, explanation: '' }); return result;
  }
  const fr = parse(String(content.body_markup_fr || '')), en = parse(String(content.body_markup_en || ''));
  return fr.map((p, i) => ({ text_fr: p.text, text_en: en[i]?.text || '', interactive: p.interactive, suspicious: p.suspicious, explanation_fr: p.explanation, explanation_en: en[i]?.explanation || '' }));
}
export function PhishingEditor({ content, onChange, lang }: { content: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void; lang: Lang }) {
  const pieces = mailPieces(content);
  function savePieces(next: MailPiece[]) { const body = (l: Lang) => next.map(p => p.interactive ? '[[' + p[l === 'fr' ? 'text_fr' : 'text_en'] + '|' + (p.suspicious ? 'suspicious' : 'safe') + ':' + p[l === 'fr' ? 'explanation_fr' : 'explanation_en'] + ']]' : p[l === 'fr' ? 'text_fr' : 'text_en']).join(''); onChange({ ...content, body_markup_fr: body('fr'), body_markup_en: body('en') }); }
  return <div className="ce-subitems ce-phishing"><p className="ui-hint">{t(lang, 'studio.composeAFictionalEmailAddClues')}</p>
    {(['from', 'subject'] as const).map(zone => <section className="ce-subitem" key={zone}><BilingualFields label={t(lang, zone === 'from' ? 'studio.sender' : 'studio.subject')} fr={String(content['email_' + zone + '_fr'] || '')} en={String(content['email_' + zone + '_en'] || '')} onChange={(l, v) => onChange({ ...content, ['email_' + zone + '_' + l]: v })} />
      <Checkbox checked={Boolean(content[zone + '_is_element'])} onChange={checked => onChange({ ...content, [zone + '_is_element']: checked })}>{t(lang, 'studio.includeThisFieldAsAClue')}</Checkbox>
      {Boolean(content[zone + '_is_element']) && <><Checkbox checked={Boolean(content[zone + '_is_suspicious'])} onChange={checked => onChange({ ...content, [zone + '_is_suspicious']: checked })}>{t(lang, 'studio.suspiciousClue')}</Checkbox><BilingualFields label={t(lang, 'studio.explanation')} rows={2} fr={String(content[zone + '_explanation_fr'] || '')} en={String(content[zone + '_explanation_en'] || '')} onChange={(l, v) => onChange({ ...content, [zone + '_explanation_' + l]: v })} /></>}</section>)}
    <h4>{t(lang, 'studio.emailBody')}</h4>{pieces.map((piece, index) => <div className="ce-subitem" key={index}><div className="ce-subitem-head"><h4>{t(lang, piece.interactive ? 'studio.interactiveClue' : 'studio.plainText')}</h4>{piece.interactive && <IconButton size="sm" icon={Trash2} className="ce-danger-icon" label={t(lang, 'studio.deleteThisClue')} onClick={() => savePieces(pieces.filter((_, i) => i !== index))} />}</div>
      <BilingualFields label={t(lang, 'studio.displayedText')} rows={piece.interactive ? 2 : 3} fr={piece.text_fr} en={piece.text_en} onChange={(l, v) => savePieces(pieces.map((p, i) => i === index ? { ...p, ['text_' + l]: v } : p))} />
      {piece.interactive && <><Checkbox checked={piece.suspicious} onChange={checked => savePieces(pieces.map((p, i) => i === index ? { ...p, suspicious: checked } : p))}>{t(lang, 'studio.suspiciousClue')}</Checkbox>
        <BilingualFields label={t(lang, 'studio.explanation')} rows={2} fr={piece.explanation_fr} en={piece.explanation_en} onChange={(l, v) => savePieces(pieces.map((p, i) => i === index ? { ...p, ['explanation_' + l]: v } : p))} /></>}
    </div>)}
    <Button icon={Plus} onClick={() => savePieces([...pieces, { text_fr: t(lang, 'studio.newClue'), text_en: 'New clue', interactive: true, suspicious: true, explanation_fr: 'Expliquez cet indice.', explanation_en: 'Explain this clue.' }, { text_fr: '\n', text_en: '\n', interactive: false, suspicious: false, explanation_fr: '', explanation_en: '' }])}>{t(lang, 'studio.addAnEmailClue')}</Button>
  </div>;
}

// ---- Author preview (same learner components, nothing saved) ----
export function PreviewBlock({ block, lang }: { block: LearningBlock; lang: Lang }) {
  const answer = (choices: string[]) => Array.isArray(block.correct_answer) ? block.correct_answer.map(i => choices[i]).join(' · ')
    : typeof block.correct_answer === 'boolean' ? t(lang, block.correct_answer ? 'studio.true' : 'studio.false') : choices[Number(block.correct_answer)];
  return <article className="ce-preview-block"><span className="ce-preview-kind">{blockLabel(block.kind, lang)}</span><h3>{block.title}</h3>
    {block.body && block.kind !== 'scenario' && <SafeText className="m-prose" text={block.body} />}
    {block.kind === 'video' && <><video controls src={block.url} preload="metadata" /><details><summary>{t(lang, 'studio.transcript')}</summary><p className="m-prose">{block.transcript}</p></details></>}
    {block.kind === 'pdf' && <object data={block.url} type="application/pdf" width="100%" height="420"><a href={block.url} target="_blank" rel="noreferrer">{t(lang, 'studio.openDocument')}</a></object>}
    {block.kind === 'scenario' && (() => { const step = (block.steps || [])[0]; if (!step) return null; const right = step.decisions.find(d => d.is_correct); return <><SafeText className="m-prose" text={step.situation_body} /><fieldset className="ce-preview-choices"><legend className="sr-only">{block.title}</legend>{step.decisions.map(decision => <label key={decision.id}><input type="radio" name={'preview-' + block.id} />{decision.label}</label>)}</fieldset><details><summary>{t(lang, 'studio.showAnswerAuthor')}</summary><p>{right?.label}</p>{right?.consequence_body && <p className="ui-hint">{right.consequence_body}</p>}<p>{step.debrief_body}</p></details></>; })()}
    {questionKinds.includes(block.kind) && (() => { const choices = block.kind === 'true_false' ? [t(lang, 'studio.true'), t(lang, 'studio.false')] : block.choices || []; return <><fieldset className="ce-preview-choices"><legend className="sr-only">{block.title}</legend>{choices.map((choice, index) => <label key={index}><input type={block.kind === 'mcq_multiple' ? 'checkbox' : 'radio'} name={'preview-' + block.id} />{choice}</label>)}</fieldset><details><summary>{t(lang, 'studio.showAnswerAuthor')}</summary><p>{answer(block.choices || [])}</p><p>{block.explanation}</p></details></>; })()}
    {interactionKinds.includes(block.kind) && <InteractiveBlocks key={block.id} lang={lang} block={{
      id: block.id, kind: block.kind, title: block.title, body: block.body || '',
      ...(block.cards ? { cards: block.cards.map(card => ({ front: card.front, back: card.back })) } : {}),
      ...(block.items ? { items: block.items.map(item => ({ id: item.id, title: item.title, body: item.body })) } : {}),
    }} />}
  </article>;
}
export function PreviewModule({ draft, lang }: { draft: ModuleDraft; lang: Lang }) {
  if (draft.content_type === 'learning_blocks') return <>{moduleBlocks(draft).map(b => <PreviewBlock key={b.id} block={b} lang={lang} />)}</>;
  if (draft.content_type === 'phishing_sim') return <div className="ce-preview-block"><h3>{String(draft.content?.['email_subject_fr'] || '')}</h3><p>{String(draft.content?.['email_from_fr'] || '')}</p><div className="m-prose">{mailPieces(draft.content || {}).map((p, i) => p.interactive ? <mark key={i}>{p.text_fr}</mark> : <span key={i}>{p.text_fr}</span>)}</div></div>;
  if (draft.content_type === 'interactive_slides') {
    const slides = (Array.isArray(draft.content?.slides) ? draft.content!.slides : []) as { title_fr?: string; body_fr?: string }[];
    return <>{slides.map((slide, i) => <div className="ce-preview-block" key={i}><span className="ce-preview-kind">{t(lang, 'studio.slide') + (i + 1)}</span><h3>{slide.title_fr}</h3><SafeText className="m-prose" text={slide.body_fr || ''} /></div>)}</>;
  }
  if (draft.content_type === 'video') return <div className="ce-preview-block"><video controls src={draft.content_url_fr} preload="metadata" /></div>;
  if (draft.content_type === 'pdf') return <div className="ce-preview-block"><object data={draft.content_url_fr} type="application/pdf" width="100%" height="520"><a href={draft.content_url_fr} target="_blank" rel="noreferrer">PDF</a></object></div>;
  return <div className="ce-preview-block"><SafeText className="m-prose" text={draft.article_fr || ''} /></div>;
}
export const unknownBlockIcon = HelpCircle;
