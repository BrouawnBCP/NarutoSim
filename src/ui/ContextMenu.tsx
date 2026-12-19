import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  /** Trait de séparation au-dessus de l'option. */
  separator?: boolean;
  /** Options rangées sous un même intitulé, déplié au clic (menu compact). */
  group?: string;
}

export interface MenuRequest {
  x: number;
  y: number;
  title?: string;
  items: MenuItem[];
}

/**
 * Menu du clic droit, affiché à la position de la souris. Se ferme au clic ailleurs,
 * avec Échap, au défilement ou au redimensionnement de la fenêtre.
 */
export function ContextMenu({ menu, onClose }: { menu: MenuRequest; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(null), [menu]);

  // Garde le menu dans l'écran : il s'ouvre vers le haut / la gauche près des bords.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(menu.x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(menu.y, window.innerHeight - height - 4)),
    });
  }, [menu, open]);
  useEffect(() => ref.current?.querySelector('button')?.focus(), [menu]);

  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    window.addEventListener('wheel', onClose, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('wheel', onClose);
    };
  }, [onClose]);

  /** Flèches haut / bas pour passer d'une option à l'autre. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll('button') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  const option = (item: MenuItem, nested = false) => (
    <button
      key={item.label}
      role="menuitem"
      className={[item.separator && !nested && 'separator', nested && 'nested'].filter(Boolean).join(' ') || undefined}
      onClick={() => {
        onClose();
        item.onSelect();
      }}
    >
      {item.label}
    </button>
  );

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      style={pos}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.title && <div className="context-menu-title">{menu.title}</div>}
      {menu.items.map((item, i) => {
        const group = item.group;
        if (!group) return option(item);
        // Un groupe s'affiche à la place de sa première option.
        if (menu.items.findIndex((x) => x.group === group) !== i) return null;
        return (
          <Fragment key={group}>
            <button
              role="menuitem"
              aria-expanded={open === group}
              className={`context-group${item.separator ? ' separator' : ''}`}
              onClick={() => setOpen(open === group ? null : group)}
            >
              {group}
              <span aria-hidden="true">{open === group ? '▾' : '›'}</span>
            </button>
            {open === group && menu.items.filter((x) => x.group === group).map((x) => option(x, true))}
          </Fragment>
        );
      })}
    </div>
  );
}
