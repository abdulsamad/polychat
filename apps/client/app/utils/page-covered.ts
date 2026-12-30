/** A dialog, sheet or menu hides the page behind it from assistive technology while it is open. */
export const isPageCovered = () =>
  Boolean(document.querySelector('main')?.closest('[aria-hidden="true"], [inert]'));
