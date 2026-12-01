// Adding notes, over the page: a click picks the area around it, a drag the
// box it draws, and a small field takes the person's words; Browser keeps a
// picture of the area with them, never a guess at which element was meant.
// Notes show as numbered pins on the page and in the tray, where Add to puts
// them in a conversation's message box.

import { problemOf } from "@matter/sdk";
import { Button, MenuField, ProblemNotice, Tooltip, useWindowKeys } from "@matter/ui";
import { useContext, useEffect, useRef, useState } from "react";
import { type Drawn, inSurface } from "../src/drawn.js";
import type { NoteDestination, NoteView, TabView } from "../src/view.js";
import { draggedBox, pickedArea, pinsOf, sourceWords } from "./format.js";
import { Icon } from "./icons.js";
import { DrawnContext } from "./over.js";

/** What failed, as the window says it. */
type Problem = ReturnType<typeof problemOf>;

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
/** An area the person marked, in the page's view as the page was drawn
 * then, and where that view was in the page. */
export type Marked = { area: Box; at: { pageX: number; pageY: number } };

export function AnnotateLayer({
  tab,
  on,
  onMark,
  onAdd,
  onLeave,
}: {
  tab: TabView;
  /** Adding notes: the layer takes the pointer. */
  on: boolean;
  /** Where the person marked `shown` (this layer's pixels), as the page says
   * it is drawn right then; nothing when the page couldn't say. */
  onMark(shown: Box): Promise<Marked | undefined>;
  /** Adds a note on what was marked, of the page as it is at `visit`. */
  onAdd(comment: string, marked: Marked, visit: number): Promise<boolean>;
  onLeave(): void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  /** A press under way, by the pointer that made it: no other pointer moves or ends it. */
  const [drag, setDrag] = useState<{ pointer: number; from: Point; to: Point } | undefined>();
  /** What a press picked: `shown` as the window draws it, and where the page
   * said it is (`marked`, asked as the press ends). */
  const [picked, setPicked] = useState<
    { shown: Box; marked: Promise<Marked | undefined>; visit: number } | undefined
  >();
  const [problem, setProblem] = useState<Problem | undefined>();

  // Leaving the mode or the page drops what was being picked.
  useEffect(() => {
    if (!on) {
      setDrag(undefined);
      setPicked(undefined);
    }
  }, [on]);
  useEffect(() => {
    setDrag(undefined);
    setPicked(undefined);
  }, [tab.visit, tab.id]);

  /** Where a pointer event is in the page's view, as Matter draws it. */
  const pageAt = (event: { clientX: number; clientY: number }) => {
    const rect = layer.current?.getBoundingClientRect();
    return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : { x: 0, y: 0 };
  };
  const view = () => {
    const rect = layer.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  };

  const placed = (box: Box): React.CSSProperties => ({
    left: box.x,
    top: box.y,
    width: box.width,
    height: box.height,
  });

  const pins = pinsOf(tab);
  // How the page is drawn here, for its pins.
  const drawn = useContext(DrawnContext);
  const dragging = on && drag ? draggedBox(drag.from, drag.to, view()) : undefined;

  return (
    <div
      ref={layer}
      className={`browser-annotate${on ? " on" : ""}`}
      aria-hidden={!on && pins.length === 0}
      onPointerMove={(event) => {
        if (on && drag && drag.pointer === event.pointerId && !picked)
          setDrag({ ...drag, to: pageAt(event) });
      }}
      onPointerDown={(event) => {
        if (!on || picked || drag || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const at = pageAt(event);
        setDrag({ pointer: event.pointerId, from: at, to: at });
      }}
      onPointerUp={(event) => {
        if (!on || !drag || drag.pointer !== event.pointerId || picked) return;
        setDrag(undefined);
        setProblem(undefined);
        const shown = pickedArea(drag.from, pageAt(event), view());
        setPicked({ shown, marked: onMark(shown), visit: tab.visit });
      }}
      // The system took the pointer (a gesture, another window): the press ends unpicked.
      onPointerCancel={(event) => {
        if (drag && drag.pointer === event.pointerId) setDrag(undefined);
      }}
      onLostPointerCapture={(event) => {
        if (drag && drag.pointer === event.pointerId) setDrag(undefined);
      }}
    >
      {dragging && <div className="browser-annotate-region" style={placed(dragging)} />}
      {picked && (
        <>
          <div className="browser-annotate-region picked" style={placed(picked.shown)} />
          <Composer
            anchor={{ x: picked.shown.x, y: picked.shown.y + picked.shown.height }}
            bounds={layer.current?.getBoundingClientRect()}
            problem={problem}
            onSave={async (comment) => {
              try {
                const marked = await picked.marked;
                if (!marked) return;
                const added = await onAdd(comment, marked, picked.visit);
                if (added) setPicked(undefined);
              } catch (error) {
                setProblem(problemOf(error));
              }
            }}
            onCancel={() => {
              setPicked(undefined);
              setProblem(undefined);
            }}
          />
        </>
      )}
      {pins.map((note) => (
        <Pin key={note.id} note={note} drawn={drawn} />
      ))}
      {on && !picked && <EscapeToLeave onLeave={onLeave} />}
    </div>
  );
}

/** Escape stops adding notes, keeping them. */
function EscapeToLeave({ onLeave }: { onLeave(): void }) {
  useWindowKeys((event) => {
    if (event.key === "Escape") onLeave();
  });
  return null;
}

/** A note's pin at its area's top right, where the page draws it. */
function Pin({ note, drawn }: { note: NoteView; drawn: Drawn }) {
  const area = inSurface(note.area, drawn);
  const x = area.x + area.width;
  const y = area.y;
  return (
    <span
      className="browser-pin"
      style={{ left: Math.max(x, 12), top: Math.max(y, 12) }}
      title={note.comment}
      role="img"
      aria-label={`Note ${note.n}: ${note.comment}`}
    >
      {note.n}
    </span>
  );
}

function Composer({
  anchor,
  bounds,
  problem,
  onSave,
  onCancel,
}: {
  anchor: { x: number; y: number };
  bounds: DOMRect | undefined;
  problem: Problem | undefined;
  onSave(comment: string): Promise<void>;
  onCancel(): void;
}) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const width = 300;
  const left = Math.max(8, Math.min(anchor.x, (bounds?.width ?? 800) - width - 8));
  const below = anchor.y + 8;
  const top = below + 150 > (bounds?.height ?? 600) ? Math.max(8, anchor.y - 170) : below;
  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    await onSave(text.trim());
    setSaving(false);
  };
  return (
    <form
      className="browser-composer"
      aria-label="New note"
      style={{ left, top, width }}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <textarea
        ref={field}
        aria-label="Your note"
        placeholder="Your note"
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      {problem && <ProblemNotice problem={problem} />}
      <div className="browser-composer-actions">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!text.trim() || saving}>
          {saving ? "Adding…" : "Add note"}
        </Button>
      </div>
    </form>
  );
}

/** The tray of a tab's notes, and where they go. */
export function NotesTray({
  tab,
  conversations,
  onEdit,
  onRemove,
  onSend,
}: {
  tab: TabView;
  /** Where they can go, first choice first. */
  conversations: readonly NoteDestination[];
  onEdit(note: string, comment: string): void;
  onRemove(note: string): void;
  onSend(to: string | undefined): Promise<void>;
}) {
  /** The conversation the person picked, by its agent's id: none is Matter's agent. */
  const [picked, setPicked] = useState<{ to: string | undefined }>();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<Problem | undefined>();
  const [editing, setEditing] = useState<string | undefined>();
  if (tab.notes.length === 0) return null;
  const chosen =
    (picked && conversations.find((each) => each.to === picked.to)) ?? conversations[0];
  return (
    <section className="browser-tray" aria-label="Notes">
      <header className="browser-tray-head">
        <span>Notes</span>
        <span className="browser-tray-count">{tab.notes.length}</span>
      </header>
      <ol className="browser-tray-list">
        {tab.notes.map((note) => (
          <li key={note.id} className={note.visit === tab.visit ? "" : "elsewhere"}>
            <span className="browser-tray-n">{note.n}</span>
            <div className="browser-tray-note">
              {editing === note.id ? (
                <input
                  className="browser-tray-edit"
                  aria-label={`Edit note ${note.n}`}
                  defaultValue={note.comment}
                  // biome-ignore lint/a11y/noAutofocus: the person just asked to edit this note.
                  autoFocus
                  onBlur={(event) => {
                    const value = event.target.value.trim();
                    if (value && value !== note.comment) onEdit(note.id, value);
                    setEditing(undefined);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setEditing(undefined);
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="browser-tray-comment"
                  title={note.visit === tab.visit ? "Edit" : "Made before this page changed · Edit"}
                  onClick={() => setEditing(note.id)}
                >
                  {note.comment}
                </button>
              )}
              {note.source && (
                <span
                  className="browser-tray-source"
                  title={`From the page's development build: ${[
                    note.source.component,
                    note.source.file &&
                      `${note.source.file}${note.source.line ? `:${note.source.line}` : ""}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}`}
                >
                  {sourceWords(note.source)}
                </span>
              )}
            </div>
            {!note.image && <span className="browser-tray-unpictured">No picture</span>}
            <Tooltip label="Remove">
              <Button
                type="button"
                aria-label={`Remove note ${note.n}`}
                onClick={() => onRemove(note.id)}
                icon={<Icon name="close" size={12} />}
              />
            </Tooltip>
          </li>
        ))}
      </ol>
      {problem && <ProblemNotice problem={problem} />}
      <footer className="browser-tray-foot">
        {conversations.length > 1 && (
          <MenuField
            className="browser-tray-conversation"
            size="sm"
            label="Conversation"
            value={chosen?.to ?? ""}
            options={conversations.map((each) => ({ value: each.to ?? "", label: each.title }))}
            onChange={(to) => setPicked({ to: to || undefined })}
          />
        )}
        <Button
          size="sm"
          variant="primary"
          disabled={!chosen || sending}
          onClick={async () => {
            if (!chosen) return;
            setSending(true);
            setProblem(undefined);
            try {
              await onSend(chosen.to);
            } catch (error) {
              setProblem(problemOf(error));
            }
            setSending(false);
          }}
        >
          <Icon name="send" size={13} />
          {sending
            ? "Adding…"
            : conversations.length > 1
              ? "Add to message"
              : `Add to message for ${chosen?.title ?? "an agent"}`}
        </Button>
      </footer>
    </section>
  );
}
