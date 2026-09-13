import { useEffect, useRef, useState } from 'react';

export interface WindowControlActions {
  readonly onQuit: () => void;
  readonly onResetPosition: () => void;
  readonly onToggleClickThrough: (enabled: boolean) => void;
}

export interface WindowControlsProps extends WindowControlActions {
  readonly clickThrough: boolean;
}

/**
 * The window's own menu.
 *
 * A frameless, always-on-top window has no close button, and a tray icon is not
 * a substitute: Windows 11 hides new tray icons in an overflow flyout by
 * default, so "quit from the tray" means "quit from a menu you have to know
 * exists, behind a chevron you have to find". Task Manager should never be the
 * answer to "how do I close this".
 *
 * The tray keeps its menu too - it is the only way back out of click-through
 * mode, where nothing in this window can be clicked at all.
 */
export function WindowControls({
  clickThrough,
  onQuit,
  onResetPosition,
  onToggleClickThrough,
}: WindowControlsProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent): void => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="kiku-controls" ref={containerRef}>
      <button
        type="button"
        className="kiku-controls__trigger"
        onClick={() => {
          setOpen((value) => !value);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="키쿠 설정"
        title="키쿠 설정"
      >
        ⋯
      </button>

      {open ? (
        <div className="kiku-controls__menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="kiku-controls__item"
            onClick={() => {
              setOpen(false);
              onResetPosition();
            }}
          >
            위치 초기화
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={clickThrough}
            className="kiku-controls__item"
            onClick={() => {
              setOpen(false);
              onToggleClickThrough(!clickThrough);
            }}
          >
            마우스 클릭 통과
            <span className="kiku-controls__check">{clickThrough ? '켜짐' : '꺼짐'}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="kiku-controls__item kiku-controls__item--danger"
            onClick={() => {
              setOpen(false);
              onQuit();
            }}
          >
            키쿠 종료
          </button>
        </div>
      ) : null}
    </div>
  );
}
