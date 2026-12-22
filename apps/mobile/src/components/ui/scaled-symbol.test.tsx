import { render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ScaledSymbol } from './scaled-symbol';

const mockSymbol = jest.fn((_props: unknown) => null);
jest.mock('expo-symbols', () => ({ SymbolView: (props: unknown) => mockSymbol(props) }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ default: () => ({ width: 400, height: 800, scale: 2, fontScale: 1.5 }) }));

test.each([['android', 30], ['ios', 20]] as const)('on %s the box of a 20 dp symbol at 150% text is %d dp', async (os, box) => {
  jest.replaceProperty(Platform, 'OS', os);
  await render(<ScaledSymbol name={{ ios: 'checkmark', android: 'check' }} size={20} />);
  expect(mockSymbol).toHaveBeenLastCalledWith(expect.objectContaining({ size: 20, style: [{ width: box, height: box }, undefined] }));
});
