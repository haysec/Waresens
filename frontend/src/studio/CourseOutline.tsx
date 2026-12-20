import { useState } from 'react';
import { ArrowUpDown, Copy, GripVertical, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Lang } from '../types';
import type { ManagedModule } from '../management-types';
import { Badge, Button, EmptyState, Menu, cx } from '../components/ui';
import { contentTypeLabel, moduleBlocks, supportedContentTypes } from './blocks';
import { t } from '../i18n';

export const moduleNumber = (index: number) => String(index + 1).padStart(2, '0');

/** Course outline: numbered modules, block count, drag & drop reordering and a ••• menu per module. */
export function CourseOutline({ modules, selectedId, creating, lang, disabled, onSelect, onCreate, onEdit, onDuplicate, onMove, onDelete, onReorder }: {
  modules: ManagedModule[]; selectedId: number | null; creating: boolean; lang: Lang; disabled: boolean;
  onSelect: (module: ManagedModule) => void; onCreate: () => void; onEdit: (module: ManagedModule) => void; onDuplicate: (module: ManagedModule) => void;
  onMove: (module: ManagedModule) => void; onDelete: (module: ManagedModule) => void; onReorder: (from: number, to: number) => void;
}) {
  const [dragged, setDragged] = useState<number | null>(null), [over, setOver] = useState<number | null>(null);
  return <section className="ce-outline" aria-labelledby="ce-outline-title">
    <header className="ce-outline-head">
      <h2 id="ce-outline-title">{t(lang, 'studio.modules')}<span className="ui-tab-count">{modules.length}</span></h2>
      <Button size="sm" variant="ghost" icon={Plus} disabled={disabled} onClick={onCreate}>{t(lang, 'studio.newModule')}</Button>
    </header>
    {modules.length ? <ol className="ce-outline-list">{modules.map((module, index) => {
      const count = moduleBlocks(module).length, legacy = !supportedContentTypes.includes(module.content_type);
      return <li key={module.id} className={cx('ce-outline-item', selectedId === module.id && 'is-active', over === index && dragged !== index && 'is-drop-target')}
        draggable={!disabled} onDragStart={() => setDragged(index)} onDragEnd={() => { setDragged(null); setOver(null); }}
        onDragOver={event => { event.preventDefault(); setOver(index); }}
        onDrop={event => { event.preventDefault(); if (dragged !== null && dragged !== index) onReorder(dragged, index); setDragged(null); setOver(null); }}>
        <GripVertical className="ce-drag-handle" size={16} aria-hidden="true" />
        <button type="button" className="ce-outline-select" aria-current={selectedId === module.id ? 'true' : undefined} onClick={() => onSelect(module)}>
          <span className="ce-outline-number">{moduleNumber(index)}</span>
          <span className="ce-outline-text"><strong>{module.title}</strong>
            <small>{module.content_type === 'learning_blocks' ? t(lang, 'studio.blockCount', { count }) : contentTypeLabel(module.content_type, lang)}</small></span>
          {legacy && <Badge tone="warning">{t(lang, 'studio.needsConversion')}</Badge>}
        </button>
        <Menu label={t(lang, 'studio.actionsForModule') + module.title} items={[
          { label: t(lang, 'studio.edit'), icon: Pencil, onSelect: () => onEdit(module) },
          { label: t(lang, 'studio.duplicate'), icon: Copy, disabled, onSelect: () => onDuplicate(module) },
          { label: t(lang, 'studio.move'), icon: ArrowUpDown, disabled: disabled || modules.length < 2, onSelect: () => onMove(module) },
          { label: t(lang, 'studio.delete'), icon: Trash2, danger: true, separatorBefore: true, disabled, onSelect: () => onDelete(module) },
        ]} />
      </li>;
    })}{creating && <li className="ce-outline-item is-active is-new"><span className="ce-outline-select"><span className="ce-outline-number">{moduleNumber(modules.length)}</span><span className="ce-outline-text"><strong>{t(lang, 'studio.newModule')}</strong><small>{t(lang, 'studio.notSaved')}</small></span></span></li>}</ol>
      : !creating && <EmptyState compact icon={Layers} title={t(lang, 'studio.noModulesYet')} description={t(lang, 'studio.createTheFirstModuleOfThe')} />}
    {modules.length > 1 && <p className="ui-hint ce-outline-hint">{t(lang, 'studio.dragAModuleToReorganizeThe')}</p>}
  </section>;
}
