import { useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { CalendarList } from './calendarSource';
import { Glass, GlassScrim } from './glass';
import { Button } from './motion';
import { CalendarAccess } from './SettingsSheet';
import { styles } from './styles';

const pages = [
  { title: '1日の流れ', body: '予定、繰り返しの項目、献立、持ち物を時系列で確認できます。タイマーもその場で使えます。' },
  { title: 'カレンダーの予定', body: '予定を表示するために、iPhoneのカレンダーを読みます。読むだけで、予定を足す・変える・消すことはありません。iPhoneの確認画面には「フルアクセス」と出ます。' },
  { title: '繰り返しと持ち物の見本', body: '初めて入れた端末には、繰り返しの項目と持ち物の見本が入っています。設定の「見本を一括で消す」で消せます。' },
] as const;

const calendarNotices = {
  sample: 'Web版では見本の予定を表示します',
  allowed: 'カレンダーの読み取りが許可されています',
  denied: 'カレンダーの読み取りが許可されていません',
};

export function OnboardingSheet({ status, refresh, finish, reduce }: {
  status?: CalendarList['status']; refresh: (request: boolean) => Promise<CalendarList | null>;
  finish: () => Promise<boolean>; reduce: boolean;
}) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  function back() {
    if (step > 0 && !saving) {
      setSaveFailed(false);
      setStep(step - 1);
    }
  }

  async function start() {
    setSaving(true);
    setSaveFailed(false);
    if (!await finish()) {
      setSaving(false);
      setSaveFailed(true);
    }
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={back} statusBarTranslucent>
      <View style={styles.sheetOverlay}>
        <GlassScrim />
        <View style={styles.sheetShell} accessibilityViewIsModal testID="onboarding-sheet">
          <Glass sheet style={[styles.sheet, { paddingTop: 16 }]}>
            <SafeAreaView edges={['bottom']} style={{ flexShrink: 1 }}>
              <ScrollView key={step} style={{ flexGrow: 0 }} contentContainerStyle={styles.sheetContent}>
                <Text accessibilityRole="header" style={styles.heading}>{pages[step].title}</Text>
                <Text style={styles.bodyText}>{pages[step].body}</Text>
                {step === 1 && (
                  !status || status === 'undetermined' ? <CalendarAccess status={status} refresh={refresh} reduce={reduce} />
                  : <Text style={styles.sub}>{calendarNotices[status]}</Text>
                )}
                {saveFailed && <Text accessibilityRole="alert" style={styles.alert}>変更を保存できませんでした</Text>}
                <View style={styles.wrap}>
                  {step > 0 && <Button label="戻る" reduce={reduce} disabled={saving} onPress={back} />}
                  {step < pages.length - 1
                    ? <Button label="次へ" primary reduce={reduce} onPress={() => setStep(step + 1)} />
                    : <Button label="始める" primary reduce={reduce} disabled={saving} onPress={() => void start()} />}
                </View>
              </ScrollView>
            </SafeAreaView>
          </Glass>
        </View>
      </View>
    </Modal>
  );
}
