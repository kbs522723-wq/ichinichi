import { useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Text, View, type HostInstance } from 'react-native';
import { Button } from './motion';
import { styles } from './styles';

export function ConfirmDelete({ question, deleteName, cancelName = `${deleteName}のをやめる`, label = '消す',
  reduce, disabled, onChange, onDelete }: {
  question: string; deleteName: string; cancelName?: string; label?: string;
  reduce: boolean; disabled: boolean; onChange?: (open: boolean) => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HostInstance>(null);
  const cancel = useRef<HostInstance>(null);
  const focusRequested = useRef(false);

  function change(next: boolean) {
    focusRequested.current = true;
    setOpen(next);
    onChange?.(next);
  }
  useLayoutEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    const frame = requestAnimationFrame(() => {
      const target = open ? cancel.current : trigger.current;
      if (!target) return;
      if (Platform.OS === 'web') target.focus();
      else AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open) return <Button label={label} accessibilityLabel={deleteName} buttonRef={trigger}
    reduce={reduce} disabled={disabled} onPress={() => change(true)} />;
  return (
    <View style={{ width: '100%' }}>
      <View style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={styles.fieldLabel}>{question}</Text>
      </View>
      <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
        <Button label="やめる" accessibilityLabel={cancelName} buttonRef={cancel}
          reduce={reduce} disabled={disabled} onPress={() => change(false)} />
        <Button label="消す" accessibilityLabel={deleteName} reduce={reduce} disabled={disabled} onPress={onDelete} />
      </View>
    </View>
  );
}
