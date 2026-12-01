import { Link } from 'expo-router';
import { Text, View } from 'react-native';

export default function WebProbe() {
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <Text>実機確認は iPhone で開いてください。</Text>
      <Link href="/">1日の流れ</Link>
    </View>
  );
}
