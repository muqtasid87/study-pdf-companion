export default function Toast({ toast, onAction }) {
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      <span>{toast.message}</span>
      {toast.action && (
        <button className="text-btn toast-action" onClick={() => onAction(toast)}>
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
