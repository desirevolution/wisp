// Keep focus inside action menus, skipping hidden and unavailable controls.
export function navigateMenu(event) {
  const { key, currentTarget } = event;
  if (event.defaultPrevented || !['Tab', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
  const buttons = [...currentTarget.querySelectorAll('button:not(:disabled):not([tabindex="-1"])')]
    .filter(button => button.getClientRects().length);
  if (!buttons.length) return;
  event.preventDefault();
  event.stopPropagation();
  const index = buttons.indexOf(document.activeElement);
  const last = buttons.length - 1;
  const backwards = key === 'ArrowUp' || (key === 'Tab' && event.shiftKey);
  let next = backwards ? (index <= 0 ? last : index - 1) : (index + 1) % buttons.length;
  if (key === 'Home') next = 0;
  if (key === 'End') next = last;
  buttons[next].focus();
}
