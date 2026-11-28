import { Modal } from './Modal';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: ['⌘', 'K'], label: 'Open instant search & command palette' },
  { keys: ['?'], label: 'Show keyboard shortcuts' },
  { keys: ['g', 'd'], label: 'Go to Discover feed' },
  { keys: ['g', 's'], label: 'Go to My Stack' },
  { keys: ['g', 'u'], label: 'Go to Submit repository' },
  { keys: ['g', 'c'], label: 'Go to Creator analytics' },
  { keys: ['1'], label: 'Switch Discover to Editorial mode' },
  { keys: ['2'], label: 'Switch Discover to Compact mode' },
  { keys: ['Esc'], label: 'Close active drawer or modal' },
];

export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard Shortcuts"
      description="Navigate Committer quickly without leaving your keyboard."
      maxWidthClass="max-w-md"
    >
      <div className="divide-y divide-[var(--border-subtle)]">
        {SHORTCUTS.map((item) => (
          <div key={item.label} className="flex items-center justify-between py-2.5 text-sm">
            <span className="text-[var(--text-secondary)]">{item.label}</span>
            <div className="flex items-center gap-1">
              {item.keys.map((k, idx) => (
                <kbd
                  key={idx}
                  className="inline-flex min-w-6 h-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-1.5 font-mono text-[11px] text-[var(--text-primary)]"
                >
                  {k}
                </kbd>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
