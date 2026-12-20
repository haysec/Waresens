import { useEffect, useId, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Eye, EyeOff, GripVertical, Layers, Pencil, Save, Trash2, X } from 'lucide-react';
import type { Lang } from '../types';
import type { LearningBlock, ModuleDraft } from '../management-types';
import { useStaggerReveal } from '../animations';
import { Badge, Button, Card, ChoiceCards, EmptyState, Field, FormSection, Input, Menu, Modal, Select, TextArea, cx } from '../components/ui';
import {
  BlockEditor, BlockPalette, PhishingEditor, PreviewBlock, PreviewModule, RichTextarea, UploadField, blockIcons, blockLabel, cloneBlock,
  contentTypeLabel, makeBlock, move, supportedContentTypes, unknownBlockIcon,
} from './blocks';
import { moduleNumber } from './CourseOutline';
import { SimulationEditor } from './SimulationEditor';
import { t } from '../i18n';


/** Selected module: header, pedagogical blocks as compact cards (edit / preview / •••), palette and save bar. */
export function ModuleEditor({ draft, moduleId, index, lang, busy, dirty, onChange, onSave, onEditInfo, onError }: {
  draft: ModuleDraft; moduleId: number; index: number; lang: Lang; busy: boolean; dirty: boolean;
  onChange: (draft: ModuleDraft) => void; onSave: () => void; onEditInfo: () => void; onError: (e: unknown) => void;
}) {
  const blocks = (draft.content?.blocks || []) as LearningBlock[];
  const [expanded, setExpanded] = useState<string | null>(blocks[0]?.id || null);
  const [previewing, setPreviewing] = useState<string | null>(null), [preview, setPreview] = useState(false), [dragged, setDragged] = useState<number | null>(null);
  // Slides still play for learners but have no editor: like unsupported exports, they are rebuilt as blocks.
  const slides = draft.content_type === 'interactive_slides', unsupported = slides || !supportedContentTypes.includes(draft.content_type);
  const simulation = draft.content_type === 'simulation';
  const previewable = (slides || !unsupported) && !simulation;
  const list = useStaggerReveal<HTMLOListElement>([blocks.length]);

  const setBlocks = (next: LearningBlock[]) => onChange({ ...draft, content: { type: 'learning_blocks', schema_version: 2, blocks: next } });
  const setBlock = (position: number, next: LearningBlock) => setBlocks(blocks.map((b, i) => i === position ? next : b));
  function add(kind: LearningBlock['kind']) { const block = makeBlock(kind); setBlocks([...blocks, block]); setExpanded(block.id); }
  function duplicate(position: number) { const copy = cloneBlock(blocks[position]); setBlocks([...blocks.slice(0, position + 1), copy, ...blocks.slice(position + 1)]); setExpanded(copy.id); }
  function convert() {
    if (!window.confirm(t(lang, 'studio.prepareThisModuleAsNativeBlocks'))) return;
    const block = makeBlock('text');
    onChange({ title: draft.title, content_type: 'learning_blocks', content: { type: 'learning_blocks', schema_version: 2, blocks: [block] } });
    setExpanded(block.id); setPreview(false);
  }

  return <form className="ce-module" onSubmit={event => { event.preventDefault(); onSave(); }} aria-labelledby="ce-module-title">
    <Card padding="md" className="ce-module-head">
      <div className="ce-module-head-text">
        <span className="ce-eyebrow">{t(lang, 'studio.module')} {moduleNumber(index)}</span>
        <h2 id="ce-module-title">{draft.title || t(lang, 'studio.untitledModule')}</h2>
        <div className="ui-chips"><Badge tone="slate">{contentTypeLabel(draft.content_type, lang)}</Badge>
          {draft.content_type === 'learning_blocks' && <Badge tone="neutral">{t(lang, 'studio.blockCount', { count: blocks.length })}</Badge>}</div>
      </div>
      <div className="ce-module-head-actions">
        <Button icon={Pencil} onClick={onEditInfo} disabled={busy}>{t(lang, 'studio.editDetails')}</Button>
        <Button icon={preview ? EyeOff : Eye} disabled={!previewable} onClick={() => setPreview(!preview)}>{preview ? t(lang, 'studio.backToEditor') : t(lang, 'studio.preview')}</Button>
      </div>
    </Card>

    <fieldset className="ce-module-body" disabled={busy}>
      {preview && slides ? <Card padding="md" className="ce-preview"><div className="ce-preview-banner"><Eye size={15} aria-hidden="true" />{t(lang, 'studio.authorPreviewNoProgressRecorded')}</div><PreviewModule draft={draft} lang={lang} /></Card>
      : unsupported ? <Card padding="md" className="ce-callout"><h3>{slides ? t(lang, 'studio.readOnlySlides') : t(lang, 'studio.rebuildThisExportAsNativeBlocks')}</h3>
        {slides && <p>{t(lang, 'studio.learnersSeeTheseSlidesAsThey')}</p>}
        {!slides && <p>{t(lang, 'studio.formatNeedsRebuild', { format: draft.content_type })}</p>}
        <Button variant="primary" icon={Layers} onClick={convert}>{t(lang, 'studio.rebuildAsNativeBlocks')}</Button></Card>
      : preview ? <Card padding="md" className="ce-preview"><div className="ce-preview-banner"><Eye size={15} aria-hidden="true" />{t(lang, 'studio.authorPreviewNoProgressRecorded')}</div><PreviewModule draft={draft} lang={lang} /></Card>
      : simulation ? <SimulationEditor draft={draft} moduleId={moduleId} dirty={dirty} lang={lang} onChange={onChange} />
      : draft.content_type === 'learning_blocks' ? <section className="ce-blocks" aria-labelledby="ce-blocks-title">
        <h3 id="ce-blocks-title" className="ce-section-title">{t(lang, 'studio.learningBlocks')}</h3>
        {blocks.length ? <ol className="ce-block-list" ref={list}>{blocks.map((block, position) => {
          const Icon = blockIcons[block.kind] || unknownBlockIcon, open = expanded === block.id, name = block.title || blockLabel(block.kind, lang);
          return <li key={block.id} className={cx('ce-block-card', open && 'is-open')} draggable={!open}
            onDragStart={() => setDragged(position)} onDragOver={event => event.preventDefault()}
            onDrop={event => { event.preventDefault(); if (dragged !== null && dragged !== position) { const next = [...blocks]; const [item] = next.splice(dragged, 1); next.splice(position, 0, item); setBlocks(next); } setDragged(null); }}>
            <div className="ce-block-row">
              <GripVertical className="ce-drag-handle" size={16} aria-hidden="true" />
              <span className="ce-block-icon"><Icon size={17} aria-hidden="true" /></span>
              <button type="button" className="ce-block-title" aria-expanded={open} onClick={() => setExpanded(open ? null : block.id)}>
                <small>{blockLabel(block.kind, lang)}</small><strong>{name}</strong></button>
              <div className="ce-block-actions">
                <Button size="sm" variant={open ? 'secondary' : 'ghost'} icon={open ? X : Pencil} onClick={() => setExpanded(open ? null : block.id)}>{open ? t(lang, 'studio.close') : t(lang, 'studio.edit')}</Button>
                <Button size="sm" variant="ghost" icon={Eye} aria-label={t(lang, 'studio.previewBlock') + name} aria-pressed={previewing === block.id} onClick={() => setPreviewing(previewing === block.id ? null : block.id)}>{t(lang, 'studio.preview')}</Button>
                <Menu label={t(lang, 'studio.actionsForBlock') + name} items={[
                  { label: t(lang, 'studio.duplicate'), icon: Copy, onSelect: () => duplicate(position) },
                  { label: t(lang, 'studio.moveUp'), icon: ArrowUp, disabled: position === 0, onSelect: () => setBlocks(move(blocks, position, -1)) },
                  { label: t(lang, 'studio.moveDown'), icon: ArrowDown, disabled: position === blocks.length - 1, onSelect: () => setBlocks(move(blocks, position, 1)) },
                  { label: t(lang, 'studio.deleteBlock'), icon: Trash2, danger: true, separatorBefore: true, onSelect: () => { if (window.confirm(t(lang, 'studio.deleteThisBlock'))) setBlocks(blocks.filter((_, i) => i !== position)); } },
                ]} />
              </div>
            </div>
            {previewing === block.id && <div className="ce-block-preview"><PreviewBlock block={block} lang={lang} /></div>}
            {open && <div className="ce-block-editor"><BlockEditor block={block} onChange={next => setBlock(position, next)} lang={lang} onError={onError} /></div>}
          </li>;
        })}</ol> : <EmptyState compact icon={Layers} title={t(lang, 'studio.noBlocksYet')} description={t(lang, 'studio.addAFirstBlockBelow')} />}
        <BlockPalette lang={lang} disabled={blocks.length >= 100} onAdd={add} />
      </section>
      : <Card padding="md" className="ce-format-editor">{draft.content_type === 'phishing_sim' ? <PhishingEditor content={draft.content || {}} onChange={content => onChange({ ...draft, content })} lang={lang} />
        : draft.content_type === 'article' ? <Field label={t(lang, 'studio.articleText')}><RichTextarea ariaLabel={t(lang, 'studio.articleText')} rows={14} value={draft.article_fr || ''} onChange={value => onChange({ ...draft, article_fr: value })} /></Field>
        : <div className="ui-form"><Field label={draft.content_type === 'pdf' ? 'PDF' : t(lang, 'studio.video')}><UploadField value={draft.content_url_fr || ''} onChange={url => onChange({ ...draft, content_url_fr: url })} accept={draft.content_type === 'pdf' ? '.pdf,application/pdf' : 'video/mp4'} lang={lang} onError={onError} /></Field>
          <Field label={t(lang, 'studio.summaryTranscript')}><TextArea rows={5} value={draft.article_fr || ''} onChange={e => onChange({ ...draft, article_fr: e.target.value })} /></Field></div>}</Card>}
    </fieldset>

    <div className="ce-save-bar">
      <span className={cx('ce-save-status', dirty && 'is-dirty')}>{dirty ? t(lang, 'studio.unsavedChanges') : t(lang, 'studio.allChangesSaved')}</span>
      <Button type="submit" variant="primary" icon={Save} loading={busy} disabled={unsupported}>{t(lang, 'studio.saveModule')}</Button>
    </div>
  </form>;
}

export type ModuleInfo = { title: string; content_type: string; position: number };

/** Drawer to create a module or edit its details (title, format for a new module, position). */
export function ModuleDialog({ lang, initial, isNew, count, busy, error, focus, simulation, onSave, onClose }: {
  lang: Lang; initial: ModuleInfo; isNew: boolean; count: number; busy: boolean; error: React.ReactNode; focus?: 'position';
  /** A simulation only holds simulation modules: no format to choose. */ simulation?: boolean;
  onSave: (info: ModuleInfo) => void; onClose: () => void;
}) {
  const formId = useId();
  const [info, setInfo] = useState(initial);
  useEffect(() => { if (focus === 'position') document.getElementById(formId + '-position')?.focus(); }, [focus, formId]);
  const positions = Array.from({ length: isNew ? count + 1 : count }, (_, i) => ({ value: i, label: t(lang, 'studio.position') + moduleNumber(i) }));
  return <Modal placement="side" title={isNew ? t(lang, 'studio.newModule') : t(lang, 'studio.editModule')}
    subtitle={isNew ? t(lang, 'studio.theModuleIsCreatedThenOpens') : initial.title}
    icon={<Layers size={20} />} onClose={onClose} busy={busy}
    footer={<><Button onClick={onClose} disabled={busy}>{t(lang, 'studio.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={busy} disabled={!info.title.trim()}>{isNew ? t(lang, 'studio.createModule') : t(lang, 'studio.save')}</Button></>}>
    <form id={formId} className="ui-form" noValidate onSubmit={event => { event.preventDefault(); if (info.title.trim()) onSave({ ...info, title: info.title.trim() }); }}>
      {error}
      <FormSection title={t(lang, 'studio.details')}>
        <Field label={t(lang, 'studio.moduleTitle')}><Input required value={info.title} onChange={e => setInfo({ ...info, title: e.target.value })} placeholder={t(lang, 'studio.eGSpotAnUnusualRequest')} /></Field>
        {isNew && !simulation && <ChoiceCards name={formId + '-format'} label={t(lang, 'studio.format')} columns={1} value={info.content_type} onChange={content_type => setInfo({ ...info, content_type })} options={[
          { value: 'learning_blocks', title: t(lang, 'studio.interactiveBlockJourney'), description: t(lang, 'studio.textMediaInteractionsAndQuestions') },
          { value: 'phishing_sim', title: t(lang, 'studio.phishingEmailSimulation'), description: t(lang, 'studio.aFictionalEmailToAnalyze') },
          { value: 'article', title: t(lang, 'studio.article'), description: t(lang, 'studio.aFormattedText') },
          { value: 'video', title: t(lang, 'studio.video') }, { value: 'pdf', title: 'PDF' },
        ]} />}
      </FormSection>
      <FormSection title={t(lang, 'studio.organization')}>
        <Field label={t(lang, 'studio.orderInTheCourse')}><Select id={formId + '-position'} value={info.position} onChange={e => setInfo({ ...info, position: Number(e.target.value) })} options={positions} /></Field>
      </FormSection>
    </form>
  </Modal>;
}
