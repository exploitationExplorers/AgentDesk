export function revealInlineNearest(container: HTMLElement, item: HTMLElement) {
  if (container.scrollWidth <= container.clientWidth) return;
  const containerRect = container.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  if (itemRect.left < containerRect.left) {
    container.scrollLeft += itemRect.left - containerRect.left;
  } else if (itemRect.right > containerRect.right) {
    container.scrollLeft += itemRect.right - containerRect.right;
  }
}
