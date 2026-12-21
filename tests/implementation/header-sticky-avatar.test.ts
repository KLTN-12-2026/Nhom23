import React from 'react';
import { useQuery } from '@tanstack/react-query';
import HeaderBottom from '../../apps/user-ui/src/shared/widgets/header-bottom';

jest.mock('react', () => ({ ...jest.requireActual('react'), useState: jest.fn(), useRef: jest.fn(), useEffect: jest.fn(), useLayoutEffect: jest.fn(), useCallback: jest.fn() }));
jest.mock('next/link', () => ({ __esModule: true, default: 'a' }));
jest.mock('next/navigation', () => ({ usePathname: jest.fn(() => '/') }));
jest.mock('@tanstack/react-query', () => ({ useQuery: jest.fn() }));
jest.mock('@packages/components/storefront-language', () => ({ useStorefrontText: () => ({ t: (text: string) => text, locale: 'en-US' }) }));
jest.mock('@/utils/axioInstance', () => ({ __esModule: true, default: { get: jest.fn() } }), { virtual: true });
jest.mock('../../apps/user-ui/src/hooks/useUser', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../apps/user-ui/src/store', () => ({ useStore: (selector: any) => selector({ wishlist: [], cart: [] }) }));
jest.mock('../../apps/user-ui/src/shared/components/account-tools', () => ({ NotificationBadge: 'notification-badge' }));

const useUser = jest.requireMock('../../apps/user-ui/src/hooks/useUser').default as jest.Mock;
const AVATAR = 'https://ik.imagekit.io/shop/avatar.png';

function nodes(tree: any): any[] {
  const result: any[] = [];
  const visit = (node: any) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!React.isValidElement(node)) return;
    result.push(node); visit((node as any).props.children);
  };
  visit(tree); return result;
}
const nodeText = (node: any): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(nodeText).join('') : node?.props ? nodeText(node.props.children) : '';

/** Persistent hook state so a scroll event can move the header into its sticky branch. */
function component(renderComponent: () => any) {
  const hooks: any[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  let tree: any;
  const install = () => {
    (React.useState as jest.Mock).mockImplementation((initial: any) => {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks[index], (value: any) => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }];
    });
    (React.useRef as jest.Mock).mockImplementation((initial: any) => {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    });
    (React.useEffect as jest.Mock).mockImplementation((effect: () => void, deps?: any[]) => {
      const index = cursor++;
      if (!(index in hooks) || !deps || deps.some((value, i) => !Object.is(value, hooks[index]?.[i]))) {
        hooks[index] = deps; effects.push(effect);
      }
    });
    (React.useLayoutEffect as jest.Mock).mockImplementation(() => {});
    (React.useCallback as jest.Mock).mockImplementation((callback: any) => callback);
  };
  const render = () => {
    install(); cursor = 0; effects = [];
    tree = renderComponent(); effects.forEach(effect => effect());
    return tree;
  };
  render();
  return { render, all: () => nodes(tree) };
}

const scrollHandlers: (() => void)[] = [];
const fakeWindow = {
  scrollY: 0,
  addEventListener: (type: string, handler: () => void) => { if (type === 'scroll') scrollHandlers.push(handler); },
  removeEventListener: jest.fn(),
};
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

beforeEach(() => {
  scrollHandlers.length = 0;
  fakeWindow.scrollY = 0;
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: fakeWindow });
  (useQuery as jest.Mock).mockReturnValue({ data: { categories: ['CPU'] }, isLoading: false, isError: false, refetch: jest.fn() });
  useUser.mockReturnValue({ user: { id: 'buyer-one', name: 'An Nguyen', avatar: AVATAR }, isLoading: false });
});

afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

const classes = (node: any) => String(node.props.className ?? '').split(/\s+/).filter(Boolean);
const scrollDown = (app: ReturnType<typeof component>) => {
  fakeWindow.scrollY = 500;
  scrollHandlers.forEach(handler => handler());
  app.render();
};

test('the sticky header keeps showing the signed-in avatar image after scrolling', () => {
  const app = component(() => HeaderBottom());
  const scroll = app.all().find((node: any) => node.type === 'div' && String(node.props.className).includes('fixed top-0'));

  scrollDown(app);
  const stickyRoot = app.all().find((node: any) => node.type === 'div' && String(node.props.className).includes('fixed top-0'));
  expect(scroll).toBeUndefined();          // not sticky at the top of the page
  expect(stickyRoot).toBeDefined();        // sticky after scrolling

  const avatar = app.all().find((node: any) => node.type === 'img');
  expect(avatar).toBeDefined();
  expect(avatar.props.src).toBe(AVATAR);
});

test('the sticky account link is no longer hidden below the xl breakpoint', () => {
  const app = component(() => HeaderBottom());
  scrollDown(app);
  const profileLink = app.all().find((node: any) => node.type === 'a' && node.props.href === '/profile' && node.props['aria-label'] === 'Profile');
  expect(profileLink).toBeDefined();
  expect(classes(profileLink)).not.toContain('hidden');
  expect(classes(profileLink)).toContain('shrink-0');
});

test('the sticky header falls back to the profile icon when no avatar is stored', () => {
  useUser.mockReturnValue({ user: { id: 'buyer-two', name: 'Binh Tran', avatar: '' }, isLoading: false });
  const app = component(() => HeaderBottom());
  scrollDown(app);
  expect(app.all().find((node: any) => node.type === 'img')).toBeUndefined();
  expect(app.all().find((node: any) => node.type === 'a' && node.props['aria-label'] === 'Profile')).toBeDefined();
});

test('a signed-out visitor keeps a sign-in entry point in the sticky header', () => {
  useUser.mockReturnValue({ user: null, isLoading: false });
  const app = component(() => HeaderBottom());
  scrollDown(app);
  const login = app.all().find((node: any) => node.type === 'a' && node.props.href === '/login' && node.props['aria-label'] === 'Đăng nhập');
  expect(login).toBeDefined();
  expect(classes(login)).not.toContain('hidden');
  expect(nodeText(app.all().find((node: any) => node.type === 'div' && String(node.props.className).includes('fixed top-0')))).toContain('Đăng nhập');
});

test('navigation text keeps the same size once the header becomes sticky', () => {
  const navLinks = (app: ReturnType<typeof component>) => app.all()
    .filter((node: any) => node.type === 'a' && ['/', '/products', '/pc-builder', '/shop', '/offers'].includes(String(node.props.href)))
    .map((node: any) => classes(node));

  const app = component(() => HeaderBottom());
  const restingSizes = navLinks(app).map(tokens => tokens.filter(token => /^(?:[a-z]+:)?text-(sm|base|lg|xl)$/.test(token))).filter(tokens => tokens.length);

  scrollDown(app);
  const stickySizes = navLinks(app).map(tokens => tokens.filter(token => /^(?:[a-z]+:)?text-(sm|base|lg|xl)$/.test(token))).filter(tokens => tokens.length);

  expect(restingSizes.length).toBeGreaterThan(0);
  expect(stickySizes.length).toBe(restingSizes.length);
  // The sticky bar may compact padding, but the text scale must not shrink.
  stickySizes.forEach((tokens, index) => expect(tokens).toEqual(restingSizes[index]));
  expect(stickySizes[0]).toEqual(expect.arrayContaining(['text-sm', 'xl:text-lg']));
});