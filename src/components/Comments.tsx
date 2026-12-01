import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addComment, deleteComment, editComment, listComments, type CommentEntry, type Owner } from '../db.ts';
import { dateTimeFmt } from '../lib/format.ts';

/** Timestamped comments, oldest first, for a recipe or a bake. */
export default function Comments({ owner }: { owner: Owner }) {
  const ownerId = 'recipeId' in owner ? owner.recipeId : owner.sessionId;
  const comments = useLiveQuery(() => listComments(owner), [ownerId]);
  const [text, setText] = useState('');

  async function handleAdd() {
    const body = text.trim();
    if (!body) return;
    await addComment(owner, body);
    setText('');
  }

  return (
    <div className="comments">
      {comments?.length === 0 && <p className="muted small">No comments yet.</p>}
      <ul className="comment-list">
        {comments?.map((c) => <CommentItem key={c.id} comment={c} />)}
      </ul>
      <textarea
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Add a comment… (Ctrl+Enter to post)"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void handleAdd();
        }}
      />
      <div className="actions">
        <button type="button" onClick={handleAdd} disabled={!text.trim()}>Add comment</button>
      </div>
    </div>
  );
}

function CommentItem({ comment }: { comment: CommentEntry }) {
  const [editing, setEditing] = useState<string | null>(null);

  async function save() {
    if (editing === null) return;
    const body = editing.trim();
    if (body && body !== comment.body) await editComment(comment.id, body);
    setEditing(null);
  }

  return (
    <li className="comment">
      <div className="row-between">
        <span className="muted tiny">
          {dateTimeFmt.format(comment.createdAt)}
          {comment.updatedAt > comment.createdAt + 1000 && ' · edited'}
        </span>
        <span className="row-actions">
          <button type="button" aria-label="Edit comment" onClick={() => setEditing(editing === null ? comment.body : null)}>✎</button>
          <button type="button" aria-label="Delete comment" onClick={() => confirm('Delete this comment?') && deleteComment(comment.id)}>✕</button>
        </span>
      </div>
      {editing === null ? (
        <p className="comment-body">{comment.body}</p>
      ) : (
        <>
          <textarea rows={3} value={editing} onChange={(e) => setEditing(e.target.value)} />
          <div className="actions">
            <button type="button" className="primary" onClick={save}>Save</button>
            <button type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </>
      )}
    </li>
  );
}
