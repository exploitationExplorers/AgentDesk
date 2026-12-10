import {
  Children,
  cloneElement,
  forwardRef,
  isValidElement,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "./cn";

type AnyProps = Record<string, unknown>;

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref && typeof ref === "object") {
    (ref as { current: T | null }).current = value;
  }
}

function composeRefs<T>(...refs: Array<Ref<T> | undefined>): (node: T | null) => void {
  return (node) => {
    for (const ref of refs) assignRef(ref, node);
  };
}

function mergeSlotProps(slotProps: AnyProps, childProps: AnyProps): AnyProps {
  const merged: AnyProps = { ...slotProps, ...childProps };
  for (const key of Object.keys(childProps)) {
    const slotValue = slotProps[key];
    const childValue = childProps[key];
    if (key === "className") {
      merged[key] = cn(slotValue as string | undefined, childValue as string | undefined);
    } else if (key === "style" && slotValue && childValue) {
      merged[key] = { ...(slotValue as object), ...(childValue as object) };
    } else if (
      /^on[A-Z]/.test(key) &&
      typeof slotValue === "function" &&
      typeof childValue === "function"
    ) {
      merged[key] = (...args: unknown[]) => {
        (childValue as (...a: unknown[]) => void)(...args);
        (slotValue as (...a: unknown[]) => void)(...args);
      };
    }
  }
  return merged;
}

export interface SlottableProps {
  children: ReactNode;
}

/** Marks the child element that receives Slot props when sibling decoration elements exist. */
export function Slottable({ children }: SlottableProps) {
  return <>{children}</>;
}

function isSlottable(child: ReactNode): child is ReactElement<SlottableProps> {
  return isValidElement(child) && child.type === Slottable;
}

export interface SlotProps extends HTMLAttributes<HTMLElement> {
  children?: ReactNode;
}

/** Zero-dependency polymorphic Slot primitive replacing @radix-ui/react-slot. */
export const Slot = forwardRef<HTMLElement, SlotProps>(({ children, ...slotProps }, ref) => {
  const childArray = Children.toArray(children);
  const slottable = childArray.find(isSlottable);

  if (slottable) {
    const target = slottable.props.children;
    if (!isValidElement(target)) return null;
    const targetProps = target.props as AnyProps & { children?: ReactNode; ref?: Ref<HTMLElement> };
    const nextChildren = childArray.map((item) =>
      item === slottable ? targetProps.children : item,
    );
    return cloneElement(
      target as ReactElement<AnyProps>,
      {
        ...mergeSlotProps(slotProps, targetProps),
        ref: composeRefs(ref, targetProps.ref),
      },
      nextChildren,
    );
  }

  if (!isValidElement(children)) return null;
  const childProps = children.props as AnyProps & { ref?: Ref<HTMLElement> };
  return cloneElement(children as ReactElement<AnyProps>, {
    ...mergeSlotProps(slotProps, childProps),
    ref: composeRefs(ref, childProps.ref),
  });
});
Slot.displayName = "Slot";
