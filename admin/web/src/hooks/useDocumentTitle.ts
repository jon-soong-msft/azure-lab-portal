import { useEffect } from 'react';

export const PRODUCT_NAME = 'Lab Backoffice';

/** Sets the browser tab title while the calling page is shown. */
export function useDocumentTitle(title: string | undefined): void {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = `${title} · ${PRODUCT_NAME}`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
