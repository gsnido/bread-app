import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  addPhoto,
  deletePhoto,
  getPhotoFull,
  listPhotos,
  setCover,
  updatePhoto,
  type Owner,
  type Photo,
  type SessionEvent,
} from '../db.ts';
import { dateTimeFmt, timeFmt } from '../lib/format.ts';
import BlobImage from './BlobImage.tsx';
import { downloadBlob } from '../lib/download.ts';
import Thumb from './Thumb.tsx';

interface Props {
  owner: Owner;
  /** For bakes: lets a photo be linked to a timeline event. */
  events?: SessionEvent[];
}

/** A photo taken within this many minutes of the latest event is linked to it automatically. */
const AUTO_LINK_MIN = 15;

export default function PhotoGallery({ owner, events }: Props) {
  const ownerId = 'recipeId' in owner ? owner.recipeId : owner.sessionId;
  const photos = useLiveQuery(() => listPhotos(owner), [ownerId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    const last = events?.length ? [...events].sort((a, b) => a.ts - b.ts).at(-1) : undefined;
    const eventId = last && Date.now() - last.ts < AUTO_LINK_MIN * 60_000 ? last.id : undefined;
    let failed = 0;
    for (const file of Array.from(files)) {
      try {
        await addPhoto(owner, file, { eventId });
      } catch {
        failed++;
      }
    }
    setBusy(false);
    if (failed) setError(`${failed} photo${failed > 1 ? 's' : ''} could not be read. Try a JPEG or PNG.`);
  }

  const eventLabel = (id?: string) => events?.find((e) => e.id === id)?.label;
  const open = photos?.find((p) => p.id === openId);

  return (
    <div className="gallery">
      {photos && photos.length > 0 && (
        <ul className="photo-grid">
          {photos.map((p) => (
            <li key={p.id}>
              <button type="button" className="photo-tile" onClick={() => setOpenId(p.id)} aria-label={p.caption || 'Open photo'}>
                <Thumb blob={p.thumb} alt={p.caption ?? ''} size={104} />
                {p.isCover === 1 && <span className="cover-tag">Cover</span>}
              </button>
              {(p.caption || eventLabel(p.eventId)) && (
                <span className="tiny muted photo-caption">{p.caption || eventLabel(p.eventId)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {photos?.length === 0 && <p className="muted small">No photos yet.</p>}

      <div className="inline-fields">
        {/* capture opens the camera directly on phones; the other button opens the photo library. */}
        <label className="button">
          Take photo
          <input type="file" accept="image/*" capture="environment" hidden disabled={busy}
            onChange={(e) => { void handleFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <label className="button">
          Choose photos
          <input type="file" accept="image/*" multiple hidden disabled={busy}
            onChange={(e) => { void handleFiles(e.target.files); e.target.value = ''; }} />
        </label>
        {busy && <span className="muted small">Saving…</span>}
      </div>
      {error && <p className="error small">{error}</p>}

      {open && <PhotoViewer photo={open} events={events} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function PhotoViewer({ photo, events, onClose }: { photo: Photo; events?: SessionEvent[]; onClose: () => void }) {
  const full = useLiveQuery(() => getPhotoFull(photo.id), [photo.id]);
  const [caption, setCaption] = useState(photo.caption ?? '');

  // Close with the Escape key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sortedEvents = events ? [...events].sort((a, b) => a.ts - b.ts) : [];

  async function handleDelete() {
    if (!confirm('Delete this photo?')) return;
    await deletePhoto(photo.id);
    onClose();
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Photo" onClick={onClose}>
      <div className="viewer" onClick={(e) => e.stopPropagation()}>
        <BlobImage blob={full ?? photo.thumb} alt={photo.caption ?? ''} />
        <p className="muted tiny">{dateTimeFmt.format(photo.createdAt)} · {photo.width}×{photo.height}</p>
        <label className="field">
          <span>Caption</span>
          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            onBlur={() => updatePhoto(photo.id, { caption: caption.trim() || undefined })}
            placeholder="e.g. Crumb shot, after 1 h cooling"
          />
        </label>
        {events && (
          <label className="field">
            <span>Timeline event</span>
            <select
              value={photo.eventId ?? ''}
              onChange={(e) => updatePhoto(photo.id, { eventId: e.target.value || undefined })}
            >
              <option value="">None</option>
              {sortedEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>{timeFmt.format(ev.ts)} · {ev.label}</option>
              ))}
            </select>
          </label>
        )}
        <div className="actions">
          <button type="button" className="primary" onClick={async () => {
            await updatePhoto(photo.id, { caption: caption.trim() || undefined });
            onClose();
          }}>Done</button>
          {photo.isCover !== 1 && <button type="button" onClick={() => setCover(photo.id)}>Make cover</button>}
          {full && (
            <button type="button" onClick={() => downloadBlob(full, `photo-${photo.id.slice(0, 8)}.jpg`)}>Download</button>
          )}
          <button type="button" className="danger" onClick={handleDelete}>Delete</button>
        </div>
      </div>
    </div>
  );
}
