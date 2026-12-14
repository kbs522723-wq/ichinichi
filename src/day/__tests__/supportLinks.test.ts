import { act, createElement } from 'react';
import { Linking } from 'react-native';
import { createRoot, type Root } from 'test-renderer';
import { SettingsSheet } from '../SettingsSheet';
import { demoData } from '../sample';
import { supportLinks } from '../supportLinks';

jest.mock('../sheets', () => ({ Sheet: require('react-native').View }));
jest.mock('../glass', () => ({ Glass: require('react-native').View }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: require('react-native').View },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (style: () => object) => style(),
}));

let root: Root;
beforeEach(() => { root = createRoot(); });
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
});

test.each(['プライバシーポリシー', 'サポート'] as const)('設定の「%s」が対応する定数のURLを開く', async label => {
  const openURL = jest.spyOn(Linking, 'openURL').mockClear().mockResolvedValue(undefined);
  await act(async () => root.render(createElement(SettingsSheet, {
    data: demoData('2026-12-15'), calendars: null, refreshCalendars: jest.fn(),
    update: jest.fn(), clearAll: jest.fn(), close: jest.fn(), onDismiss: jest.fn(), reduce: true, visible: true,
  })));
  const buttons = root.container.queryAll(node =>
    node.props.accessibilityRole === 'button' && node.props.accessibilityLabel === label);
  expect(buttons).toHaveLength(1);
  await act(async () => buttons[0].props.onClick({ nativeEvent: {} }));
  expect(openURL).toHaveBeenCalledTimes(1);
  expect(openURL).toHaveBeenCalledWith(supportLinks[label]);
});
