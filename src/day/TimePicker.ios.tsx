import DateTimePicker from '@react-native-community/datetimepicker';
import { Text, View } from 'react-native';
import type { TimePickerProps } from './TimePicker';
import { styles } from './styles';

export function TimePicker({ minute, onChange }: TimePickerProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>時刻</Text>
      <DateTimePicker accessibilityLabel="時刻" mode="time" display="spinner" locale="ja-JP" timeZoneName="UTC"
        value={new Date(Date.UTC(2000, 0, 1, 0, minute))}
        onValueChange={(_event, date) => onChange(date.getUTCHours() * 60 + date.getUTCMinutes())} />
    </View>
  );
}
