import { lazy, type ComponentType } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { LazyBoundary } from '~/components/lazy-boundary';
import { Start } from './home';
import { Layout } from './layout';
import { NotFound } from './not-found';
import { Unavailable } from './unavailable';

const wizardPage = () => import('~/features/wizard/wizard-page');
const SetupIndex = lazy(() => wizardPage().then((m) => ({ default: m.SetupIndex })));
const WizardPage = lazy(() => wizardPage().then((m) => ({ default: m.WizardPage })));
const SettingsPage = lazy(() =>
  import('~/features/settings/settings-page').then((m) => ({ default: m.SettingsPage })),
);
const RestorePage = lazy(() =>
  import('~/features/backup/restore-page').then((m) => ({ default: m.RestorePage })),
);
const DocsPage = lazy(() =>
  import('~/features/docs/docs-page').then((m) => ({ default: m.DocsPage })),
);
// The component showcase only exists in dev builds (tree-shaken from production).
const DevUi = import.meta.env.DEV ? lazy(() => import('./dev-ui')) : null;

// key: routes render in the same place, so without it an error would stay when the user moves on.
const page = (key: string, Page: ComponentType) => (
  <LazyBoundary key={key}>
    <Page />
  </LazyBoundary>
);

const children: RouteObject[] = [
  { index: true, element: <Start /> },
  { path: 'setup', element: page('setup', SetupIndex) },
  { path: 'setup/:stepId', element: page('wizard', WizardPage) },
  { path: 'settings', element: page('settings', SettingsPage) },
  { path: 'restore', element: page('restore', RestorePage) },
  { path: 'settings/:section', element: page('settings', SettingsPage) },
  { path: 'help/*', element: page('help', DocsPage) },
  { path: 'unavailable/:service', element: <Unavailable /> },
  ...(DevUi ? [{ path: 'dev/ui', element: page('dev', DevUi) }] : []),
  { path: '*', element: <NotFound /> },
];

export const router = createBrowserRouter([{ path: '/', element: <Layout />, children }]);
