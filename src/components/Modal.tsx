import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  maxWidth?: string;
}

export default function Modal({ isOpen, onClose, title, children, maxWidth = 'max-w-2xl' }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!isOpen || !dialog) return;
    dialog.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { dialog.close(); document.body.style.overflow = previous; };
  }, [isOpen]);

  if (!isOpen) return null;
  return <dialog ref={ref} aria-labelledby={titleId} className={`workspace-modal ${maxWidth}`}
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="bg-white rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 p-4 sm:p-6 border-b border-slate-200">
        <h2 id={titleId} className="text-xl font-bold text-slate-900">{title}</h2>
        <button type="button" aria-label="Close dialog" onClick={onClose} className="icon-button"><X size={20} /></button>
      </div>
      <div className="p-4 sm:p-6">{children}</div>
    </div>
  </dialog>;
}
