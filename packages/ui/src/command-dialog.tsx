import { Search } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";

interface CommandContextValue {
  query: string;
  setQuery: (next: string) => void;
  selectedValue: string | null;
  setSelectedValue: (value: string | null) => void;
  registerItem: (value: string, text: string, onSelect: () => void) => () => void;
  matchesQuery: (value: string, keywords?: string[]) => boolean;
  visibleCount: number;
  listboxId: string;
}

const CommandContext = createContext<CommandContextValue | null>(null);

function useCommandContext(): CommandContextValue {
  const ctx = useContext(CommandContext);
  if (!ctx) throw new Error("Command primitives must be rendered inside CommandDialog");
  return ctx;
}

export interface CommandDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  overlayClassName?: string;
  contentClassName?: string;
  children: ReactNode;
}

interface ItemEntry {
  value: string;
  text: string;
  onSelect: () => void;
}

/** Zero-dependency Spotlight-style command palette dialog replacing cmdk. */
export function CommandDialog({
  open,
  onOpenChange,
  label,
  overlayClassName,
  contentClassName,
  children,
}: CommandDialogProps) {
  const [query, setQuery] = useState("");
  const [selectedValue, setSelectedValue] = useState<string | null>(null);
  const [items, setItems] = useState<ItemEntry[]>([]);
  const listboxId = useId();
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const normalized = query.trim().toLowerCase();

  const matchesQuery = useCallback(
    (value: string, keywords?: string[]) => {
      if (!normalized) return true;
      const haystack = [value, ...(keywords ?? [])].join(" ").toLowerCase();
      return haystack.includes(normalized);
    },
    [normalized],
  );

  const registerItem = useCallback((value: string, text: string, onSelect: () => void) => {
    setItems((prev) => {
      const next = prev.filter((entry) => entry.value !== value);
      next.push({ value, text, onSelect });
      return next;
    });
    return () => {
      setItems((prev) => prev.filter((entry) => entry.value !== value));
    };
  }, []);

  const visibleItems = useMemo(
    () => (normalized ? items.filter((item) => item.text.includes(normalized)) : items),
    [items, normalized],
  );

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    return () => {
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    const first = visibleItems[0]?.value ?? null;
    setSelectedValue((current) =>
      current && visibleItems.some((item) => item.value === current) ? current : first,
    );
  }, [visibleItems]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onOpenChange(false);
      return;
    }
    if (!visibleItems.length) return;
    const index = visibleItems.findIndex((item) => item.value === selectedValue);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = visibleItems[(index + 1) % visibleItems.length];
      if (next) setSelectedValue(next.value);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = visibleItems[(index - 1 + visibleItems.length) % visibleItems.length];
      if (next) setSelectedValue(next.value);
    } else if (event.key === "Enter") {
      const active = visibleItems[index >= 0 ? index : 0];
      if (active) {
        event.preventDefault();
        active.onSelect();
      }
    }
  }

  const contextValue = useMemo<CommandContextValue>(
    () => ({
      query,
      setQuery,
      selectedValue,
      setSelectedValue,
      registerItem,
      matchesQuery,
      visibleCount: visibleItems.length,
      listboxId,
    }),
    [query, selectedValue, registerItem, matchesQuery, visibleItems.length, listboxId],
  );

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <CommandContext.Provider value={contextValue}>
      <div
        className={cn(
          "fixed inset-0 z-50 bg-slate-900/28 backdrop-blur-[8px] motion-safe:animate-fade-in",
          overlayClassName,
        )}
        onMouseDown={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={handleKeyDown}
        className={cn(
          "lb-glass lb-glass-elevated fixed left-1/2 top-[13vh] z-50 w-[min(580px,92vw)] -translate-x-1/2 overflow-hidden rounded-[20px] motion-safe:animate-fade-in",
          contentClassName,
        )}
      >
        {children}
      </div>
    </CommandContext.Provider>,
    document.body,
  );
}

export function CommandInput({
  placeholder,
  className,
}: {
  placeholder?: string;
  className?: string;
}) {
  const { query, setQuery, listboxId } = useCommandContext();
  return (
    <div className="flex items-center gap-3 border-b border-border/80 px-4.5 py-3.5">
      <Search className="h-[17px] w-[17px] shrink-0 text-brand" aria-hidden="true" />
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={listboxId}
        aria-autocomplete="list"
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={placeholder}
        className={cn(
          "w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle",
          className,
        )}
      />
      <kbd className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">
        ESC
      </kbd>
    </div>
  );
}

export function CommandList({ children, className }: { children: ReactNode; className?: string }) {
  const { listboxId } = useCommandContext();
  return (
    <div
      id={listboxId}
      role="listbox"
      className={cn("max-h-[min(420px,65dvh)] overflow-y-auto p-2", className)}
    >
      {children}
    </div>
  );
}

export function CommandEmpty({ children, className }: { children: ReactNode; className?: string }) {
  const { visibleCount } = useCommandContext();
  if (visibleCount > 0) return null;
  return (
    <div role="status" className={cn("px-3 py-6 text-center text-[13px] text-subtle", className)}>
      {children}
    </div>
  );
}

export function CommandGroup({
  heading,
  children,
  className,
}: {
  heading?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <div
      role="group"
      aria-labelledby={heading ? headingId : undefined}
      className={cn("px-1", className)}
    >
      {heading ? (
        <div id={headingId} className="px-2 py-1.5 text-[11px] font-medium text-subtle">
          {heading}
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function CommandItem({
  value,
  keywords,
  onSelect,
  className,
  children,
}: {
  value: string;
  keywords?: string[];
  onSelect: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { selectedValue, setSelectedValue, registerItem, matchesQuery } = useCommandContext();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const searchText = [value, ...(keywords ?? [])].join(" ").toLowerCase();

  useEffect(
    () => registerItem(value, searchText, () => onSelectRef.current()),
    [registerItem, value, searchText],
  );

  if (!matchesQuery(value, keywords)) return null;
  const isSelected = selectedValue === value;

  return (
    <div
      role="option"
      aria-selected={isSelected}
      data-selected={isSelected ? "true" : "false"}
      onMouseEnter={() => setSelectedValue(value)}
      onClick={() => onSelectRef.current()}
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-[11px] px-3 py-2.5 text-[13.5px] text-muted transition-colors data-[selected=true]:bg-brand/12 data-[selected=true]:text-brand",
        className,
      )}
    >
      {children}
    </div>
  );
}
