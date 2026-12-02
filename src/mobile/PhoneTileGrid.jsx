import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Lock, Plus, X } from "lucide-react";

// The home screen's tiles. Press and hold one to rearrange (drag it), take one off (the cross) or add one from the list
// of what this person may use. A tap opens the tile, as before; a swipe still scrolls the screen.

const HOLD_MS = 450; // how long a finger rests on a tile before it starts rearranging
const HOLD_MS_EDITING = 150; // while rearranging, a short hold picks a tile up, so a swipe still scrolls

function Tile({ tile, editing, onOpen, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tile.key });
  const { key, label, helper, Icon, locked } = tile;
  return (
    <div
      ref={setNodeRef}
      className={`pvx-tile${editing ? " is-editing" : ""}${isDragging ? " is-dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onContextMenu={(e) => e.preventDefault()}
      {...(editing ? attributes : {})}
      {...listeners}
    >
      <button type="button" className="pvx-tile-main" tabIndex={editing ? -1 : 0} onClick={() => { if (!editing) onOpen(key); }}>
        <Icon className="h-5 w-5" />
        <b>{label}</b>
        <small>{helper}</small>
      </button>
      {editing && !locked && (
        // a press on the cross takes the tile off; it must not pick the tile up
        <button type="button" className="pvx-tile-remove" aria-label={`Take ${label} off the home screen`} onClick={() => onRemove(key)} onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <X aria-hidden="true" />
        </button>
      )}
      {editing && locked && <span className="pvx-tile-locked" title="This one stays on your screen"><Lock aria-hidden="true" /><span className="sr-only">{label} stays on your screen</span></span>}
    </div>
  );
}

export default function PhoneTileGrid({ tiles, addable, onOpen, onMove, onRemove, onAdd, onReset, customised = false, preview = false, problem = "" }) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const delay = editing ? HOLD_MS_EDITING : HOLD_MS;
  const sensors = useSensors(
    useSensor(TouchSensor, { activationConstraint: { delay, tolerance: 8 } }),
    useSensor(MouseSensor, { activationConstraint: { delay, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const keys = tiles.map((t) => t.key);

  // leaving the rearranging state also closes the list
  useEffect(() => { if (!editing) setAdding(false); }, [editing]);

  const start = () => { setEditing(true); globalThis.navigator?.vibrate?.(15); };
  const end = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    onMove(arrayMove(keys, keys.indexOf(active.id), keys.indexOf(over.id)));
  };

  // the bar and the list sit above the whole app (the bottom bar included), whatever the screen is scrolled to
  const overlay = (node) => (typeof document === "undefined" ? null : createPortal(node, document.body));

  return (
    <>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={start} onDragEnd={end}>
        <SortableContext items={keys} strategy={rectSortingStrategy}>
          <div className={`pvx-role-actions${editing ? " is-editing" : ""}`}>
            {tiles.map((tile) => <Tile key={tile.key} tile={tile} editing={editing} onOpen={onOpen} onRemove={onRemove} />)}
          </div>
        </SortableContext>
      </DndContext>

      {!editing && <button type="button" className="pvx-tiles-edit" onClick={() => setEditing(true)}>Edit tiles</button>}
      {editing && <p className="pvx-tiles-hint" role="status">Hold a tile and drag it to move it. Tap the cross to take one off: you can add it back.{preview ? " This is a preview, so nothing is saved." : ""}</p>}
      {problem && <p className="pvx-tiles-problem" role="alert">{problem}</p>}

      {editing && overlay(
        <div className="pvx-tiles-bar" role="toolbar" aria-label="Arrange your home screen">
          <button type="button" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add a tile</button>
          <button type="button" onClick={onReset} disabled={!customised}>Standard</button>
          <button type="button" className="is-done" onClick={() => setEditing(false)}>Done</button>
        </div>
      )}

      {editing && adding && overlay(
        <div className="pvx-tiles-sheet-wrap" onClick={() => setAdding(false)}>
          <div className="pvx-tiles-sheet" role="dialog" aria-modal="true" aria-label="Add a tile" onClick={(e) => e.stopPropagation()}>
            <div className="pvx-tiles-sheet-head">
              <h2>Add a tile</h2>
              <button type="button" onClick={() => setAdding(false)} aria-label="Close"><X aria-hidden="true" /></button>
            </div>
            {addable.length === 0 && <p>Everything you can use is already on your screen.</p>}
            {addable.map((tile) => (
              <button key={tile.key} type="button" className="pvx-tiles-choice" onClick={() => onAdd(tile.key)}>
                <tile.Icon aria-hidden="true" />
                <span><b>{tile.label}</b><small>{tile.helper}</small></span>
                <Plus aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
