import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { cn } from '../lib/utils';
import { placeMenu } from '../lib/menu';
import type { MenuAnchor } from '../lib/menu';
import { isTextEntry } from '../lib/keyboard';
import { ChevronRightIcon } from '../icons';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Draw a line above this item. */
  separated?: boolean;
  /** Leave the menu open after `onSelect` (it replaces the menu's content). */
  keepOpen?: boolean;
  onSelect?: () => void;
  submenu?: MenuItem[];
}

/** How long a submenu stays open while the pointer crosses other items. */
const SUBMENU_GRACE_MS = 200;

/**
 * The floating box of a context menu: stays inside the window and closes on a
 * press elsewhere, a resize, or the window losing focus.
 */
export function MenuSurface({
  x,
  y,
  onClose,
  children,
}: {
  x: number;
  y: number;
  onClose: () => void;
  children: (anchor: MenuAnchor) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // Keep Space and the arrows away from the global playback shortcuts.
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {children({ left: x, right: x, top: y })}
    </div>
  );
}

/** A positioned panel. Also usable for non-menu content such as a small form. */
export function MenuPanel({
  anchor,
  role,
  label,
  className,
  children,
  ...handlers
}: {
  anchor: MenuAnchor;
  role: 'menu' | 'dialog';
  label: string;
  className?: string;
  children: ReactNode;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  onPointerEnter?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { left, right, top } = anchor;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const pos = placeMenu(
      { left, right, top },
      { width, height },
      {
        width: window.innerWidth,
        height: window.innerHeight,
      },
    );
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
  }, [left, right, top]);

  return (
    <div
      ref={ref}
      role={role}
      aria-label={label}
      className={cn(
        'fixed z-50 max-h-80 w-56 overflow-y-auto rounded-lg border bg-popover p-1 text-foreground shadow-lg',
        className,
      )}
      style={{ left: right, top }}
      {...handlers}
    >
      {children}
    </div>
  );
}

/**
 * A list of actions, with one level of submenus or more. Arrow keys move,
 * Right and Left open and close submenus, Enter or Space picks.
 */
export function MenuList({
  label,
  items,
  anchor,
  autoFocus = true,
  onClose,
  onBack,
  onPointerEnter,
}: {
  label: string;
  items: MenuItem[];
  anchor: MenuAnchor;
  /** Focus the first item (a submenu opened by hovering does not). */
  autoFocus?: boolean;
  onClose: () => void;
  /** In a submenu: return to the parent item. */
  onBack?: () => void;
  onPointerEnter?: () => void;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [sub, setSub] = useState<{ index: number; anchor: MenuAnchor; focus: boolean } | null>(
    null,
  );
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const keepSub = useCallback(() => clearTimeout(timer.current), []);
  useEffect(() => keepSub, [keepSub]);

  useEffect(() => {
    if (autoFocus) buttons.current.find((b) => b && !b.disabled)?.focus();
  }, [autoFocus]);

  const openSub = (index: number, focus: boolean) => {
    keepSub();
    const box = buttons.current[index]?.getBoundingClientRect();
    if (!box) return;
    setSub({ index, focus, anchor: { left: box.left, right: box.right, top: box.top - 5 } });
  };

  const select = (item: MenuItem, index: number, byKeyboard: boolean) => {
    if (item.submenu) return openSub(index, byKeyboard);
    item.onSelect?.();
    if (!item.keepOpen) onClose();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isTextEntry(e.target as HTMLElement)) return;
    const enabled = buttons.current.filter((b): b is HTMLButtonElement => !!b && !b.disabled);
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const index = buttons.current.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (i: number) => {
      setSub(null);
      enabled[(i + enabled.length) % enabled.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        focusAt(at + 1);
        break;
      case 'ArrowUp':
        focusAt(at < 0 ? -1 : at - 1);
        break;
      case 'Home':
        focusAt(0);
        break;
      case 'End':
        focusAt(-1);
        break;
      case 'ArrowRight':
        if (items[index]?.submenu) openSub(index, true);
        break;
      case 'ArrowLeft':
        onBack?.();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const open = sub ? items[sub.index] : undefined;
  return (
    <>
      <MenuPanel
        anchor={anchor}
        role="menu"
        label={label}
        onKeyDown={onKeyDown}
        onPointerEnter={onPointerEnter}
      >
        {items.map((item, i) => (
          <Fragment key={i}>
            {item.separated && <div role="separator" className="my-1 border-t" />}
            <button
              ref={(el) => {
                buttons.current[i] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              aria-haspopup={item.submenu ? 'menu' : undefined}
              aria-expanded={item.submenu ? sub?.index === i : undefined}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs focus:bg-secondary focus:outline-none disabled:opacity-40',
                sub?.index === i && 'bg-secondary',
              )}
              // `detail` is 0 when a click comes from the keyboard.
              onClick={(e) => select(item, i, e.detail === 0)}
              onPointerEnter={(e) => {
                if (item.disabled) return;
                e.currentTarget.focus({ preventScroll: true });
                if (item.submenu) {
                  if (sub?.index !== i) openSub(i, false);
                  else keepSub();
                } else if (sub) {
                  keepSub();
                  timer.current = setTimeout(() => setSub(null), SUBMENU_GRACE_MS);
                }
              }}
            >
              <span className="flex w-4 shrink-0 justify-center text-muted-foreground">
                {item.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.submenu && <ChevronRightIcon size={13} className="shrink-0" />}
            </button>
          </Fragment>
        ))}
      </MenuPanel>
      {sub && open?.submenu && (
        <MenuList
          key={`${sub.index}-${sub.focus}`}
          label={open.label}
          items={open.submenu}
          anchor={sub.anchor}
          autoFocus={sub.focus}
          onClose={onClose}
          onBack={() => {
            setSub(null);
            buttons.current[sub.index]?.focus();
          }}
          onPointerEnter={keepSub}
        />
      )}
    </>
  );
}
