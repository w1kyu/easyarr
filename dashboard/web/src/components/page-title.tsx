import { APP_NAME } from '@easyarr/shared';
import { useEffect } from 'react';

/** The browser tab says where you are, page name first. Without one it is the app name. */
export function PageTitle({ title }: { title: string }) {
  useEffect(() => {
    document.title = `${title} · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [title]);
  return null;
}
