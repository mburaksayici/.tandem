import type { AgentKind, Folder, PermissionMode } from "@shared/types";
import { ArrowUp, Check, FolderGit2, Folder as FolderIcon, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentIcon } from "../chat/AgentIcon";
import { FolderChip } from "../chat/ConvControls";
import { AGENTS, agentOf, modesOf } from "../chat/agents";
import { Select } from "../chat/Select";
import { getSettings, updateSettings } from "../settings/store";
import { api } from "../lib/api";
import { getDraft, NEW, setDraft, talk } from "../lib/drafts";
import { IMAGE_TYPES, toImages, useGrow } from "../chat/ChatView";
import { append, isDictating, MicButton, takeDictation, useLive } from "../chat/Dictation";
import type { Image } from "../chat/useChat";
import "../chat/chat.css";

/** What the form hands over. */
export type Started = [folderIds: string[], prompt: string, agent: AgentKind, model: string | null, permissionMode: PermissionMode, images: Image[]];

/** Starts a conversation in a panel and, unless "", in one of its groups. For views without a spot to put the card at: Tidy finds it one. */
export async function startIn(panelId: string, featureId: string, ...[folderIds, prompt, agent, model, permissionMode, images]: Started) {
  const conv = await api("POST /api/conversations", { body: { panelId, folderIds, prompt, agent, model, permissionMode, ...(images.length && { images }), x: 0, y: 0 } });
  talk(conv.id);
  if (featureId) await api("PATCH /api/conversations/:id", { params: { id: conv.id }, body: { featureId } });
  return conv;
}

/** Pick folders (in click order; the first is the primary cwd) and write the first prompt. With `channel` it is only the message box, which stays for the next one. */
export function NewConversation(props: {
  initialPrompt?: string;
  folders: Folder[];
  onCreate: (...started: Started) => Promise<void>;
  onCancel?: () => void;
  onConnectFolders?: () => void;
  channel?: { name: string; draft: string }; // its name and its draft key
  children?: React.ReactNode; // more pickers above the folders (the canvas's panel and group)
}) {
  const key = props.channel?.draft ?? NEW;
  const [picked, setPicked] = useState<string[]>(() => props.folders.map((f) => f.id));
  // the composer mounts with the previous panel's folders when you switch panel in it, and before they load: keep only real ones, else all
  useEffect(() => setPicked((p) => {
    const ids = props.folders.map((f) => f.id);
    const kept = p.filter((id) => ids.includes(id));
    return kept.length ? kept : ids;
  }), [props.folders]);
  const [prompt, setPrompt] = useState(() => props.initialPrompt || getDraft(key));
  useEffect(() => setDraft(key, prompt), [prompt]);
  const cancel = () => { setDraft(key, ""); props.onCancel?.(); };
  const live = useLive(key);
  const box = useRef<HTMLTextAreaElement>(null);
  const shown = live ? append(live)(prompt) : prompt;
  useGrow(box, shown, !!live);
  const [agent, setAgent] = useState<AgentKind>(() => getSettings().defaultAgent);
  const [model, setModel] = useState<string | null>(() => getSettings().defaultModel);
  const [mode, setMode] = useState<PermissionMode>(() => getSettings().defaultMode);
  const [images, setImages] = useState<(Image & { url: string })[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!props.onCancel) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onCancel]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const all = picked.length === props.folders.length;
  const ready = picked.length > 0 && (prompt.trim().length > 0 || !!live || isDictating(key) || images.length > 0) && !busy;

  const attach = async (files: Iterable<File>) => {
    const added = await toImages([...files], setError); // copy now: input, paste and drop lists empty after the event
    setImages((prev) => [...prev, ...added].slice(0, 8));
  };

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const said = await takeDictation(key); // creating while dictating takes what was said so far
    const first = (said ? append(said)(prompt) : prompt).trim();
    if (!first && !images.length) { setBusy(false); return; }
    updateSettings({ defaultAgent: agent, defaultModel: model, defaultMode: mode }); // the last choice is the next default
    if (props.channel) { setPrompt(""); setImages([]); } // the box is free for the next message while this one goes out
    try {
      await props.onCreate(picked, first, agent, model, mode, images.map(({ mediaType, data }) => ({ mediaType, data })));
      if (!props.channel) setDraft(key, "");
    } catch (err) {
      setError((err as Error).message);
      if (props.channel) { // not sent: put it back, before anything typed since
        const text = [first, getDraft(key)].filter(Boolean).join("\n");
        setDraft(key, text); // the box may be gone: another channel is open
        setPrompt(text);
        setImages((p) => [...images, ...p].slice(0, 8));
      }
    }
    setBusy(false);
  };

  const drop = {
    "data-dragging": dragging || undefined,
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); },
    onDrop: (e: React.DragEvent) => { setDragging(false); if (!e.dataTransfer.files.length) return; e.preventDefault(); void attach(e.dataTransfer.files); },
  };
  const foot = (
    <footer className="chat-foot">
      {props.channel && error && <p className="form-error" role="alert">{error}</p>}
      <div className="composer">
        {images.length > 0 && (
          <ul className="composer-images" aria-label="Attached images">
            {images.map((img, i) => (
              <li key={img.url.slice(-32) + i}>
                <img src={img.url} alt={`Attachment ${i + 1}`} />
                <button aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((p) => p.filter((_, k) => k !== i))}><X size={14} aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}
        <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(",")} multiple hidden onChange={(e) => { void attach(e.target.files ?? []); e.target.value = ""; }} />
        <textarea ref={box} autoFocus={!props.channel} rows={1} value={shown} readOnly={!!live} placeholder={props.channel ? `Message #${props.channel.name}` : `What should ${agentOf(agent).label} do?`} aria-label={props.channel ? `Message #${props.channel.name}` : "First prompt"}
          onChange={(e) => setPrompt(e.target.value)}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); } }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} />
        <div className="composer-bar">
          <button className="composer-icon" aria-label="Attach images" title="Attach images (or paste, drop)" onClick={() => fileInput.current?.click()}><ImagePlus size={18} aria-hidden /></button>
          {props.channel && props.folders.length > 1 && <FolderChip folders={props.folders} picked={picked} onPick={setPicked} />}
          <div className="conv-settings">
            <Select label="Agent" icon={<AgentIcon agent={agent} />} value={agent} options={AGENTS.map((a) => ({ value: a.id, label: a.label }))}
              onChange={(v) => { const next = v as AgentKind; setAgent(next); setModel(agentOf(next).models[0]!.id); }} />
            <Select label="Model" value={model ?? ""} disabled={agentOf(agent).models.length < 2}
              options={agentOf(agent).models.map((m) => ({ value: m.id ?? "", label: m.label }))} onChange={(v) => setModel(v || null)} />
            <Select label="Permission mode" value={mode} options={modesOf(agent).map((m) => ({ value: m.id, label: m.label, hint: m.hint }))}
              onChange={(v) => setMode(v as PermissionMode)} />
          </div>
          <span className="chat-head-fill" />
          <MicButton to={key} agent={agent} onText={(said) => setPrompt(append(said))} onError={setError} />
          <button className="composer-send" aria-label={props.channel ? "Send" : "Start conversation"} title={props.channel ? "Send (Enter)" : "Start (Enter)"} disabled={!ready} onClick={() => void submit()}><ArrowUp size={18} aria-hidden /></button>
        </div>
      </div>
    </footer>
  );
  if (props.channel) return <div className="chat channel-box" {...drop}>{foot}</div>;
  return (
    <div className="chat new-conv" aria-label="New conversation" {...drop}>
      <header className="chat-head">
        <h1 className="chat-title">New conversation</h1>
        <span className="chat-head-fill" />
        <button className="icon-btn" aria-label="Cancel" title="Cancel (Esc)" onClick={cancel}><X size={18} aria-hidden /></button>
      </header>

      <div className="chat-scroll">
        <div className="chat-col">
          {props.children}
          {props.folders.length ? (
            <fieldset className="pick">
              <legend>
                Folders <span className="dim">The agent starts in the first one you pick</span>
                <button type="button" className="link-btn" onClick={() => setPicked(all ? [] : [...picked, ...props.folders.map((f) => f.id).filter((id) => !picked.includes(id))])}>
                  {all ? "Clear" : "All"}
                </button>
              </legend>
              <div className="pick-grid">
                {props.folders.map((f) => {
                  const n = picked.indexOf(f.id);
                  return (
                    <button type="button" key={f.id} className="pick-folder" aria-pressed={n >= 0} onClick={() => toggle(f.id)} title={f.path}>
                      <span className="pick-mark">{n >= 0 ? (n === 0 ? <Check size={14} aria-hidden /> : n + 1) : null}</span>
                      {f.isGit ? <FolderGit2 size={18} aria-hidden /> : <FolderIcon size={18} aria-hidden />}
                      <span className="pick-name">{f.name}</span>
                      {n === 0 && <span className="pick-primary">Main</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <p className="pick-empty">
              This panel has no folders yet. <button type="button" className="link-btn" onClick={props.onConnectFolders}>Connect folders</button> first.
            </p>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
      </div>

      {foot}
    </div>
  );
}

/** One-of-many picker in the composer, drawn like its folder picker. */
export function Choice(props: { legend: string; items: { id: string; name: string }[]; chosen: string | undefined; onChoose: (id: string) => void }) {
  return (
    <fieldset className="pick">
      <legend>{props.legend}</legend>
      <div className="pick-grid">
        {props.items.map((it) => (
          <button type="button" key={it.id} className="pick-folder" aria-pressed={it.id === props.chosen} onClick={() => props.onChoose(it.id)}>
            <span className="pick-mark">{it.id === props.chosen && <Check size={14} aria-hidden />}</span>
            <span className="pick-name">{it.name}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
