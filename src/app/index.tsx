import { Redirect } from 'expo-router';

import DayScreen from '@/day/DayScreen';

// 実機確認（実機確認の手順.md）のときだけ、確認用の画面から始める。
// `npm run start:probe` で起動すると値が束ねに埋め込まれる。通常の起動・CI・Web では入らない。
const OPEN_PROBE = process.env.EXPO_PUBLIC_OPEN_PROBE === '1';

export default function Index() {
  if (OPEN_PROBE) return <Redirect href="/probe" />;
  return <DayScreen />;
}
