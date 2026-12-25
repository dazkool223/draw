import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { WidgetConfigurationScreenProps } from 'react-native-android-widget';
import { view } from './widget';
import { choose, drawings, refresh, type Drawings } from './widget-data';
import { chosen } from './widget-rules';

const TROUBLE = {
  offline: 'No connection. Check your internet and try again.',
  'no-key': 'Open Doodly and choose a nickname first. If you already have one, open Doodly once while you are online.',
};

/** The list of drawings to put on a widget. */
export function Chooser({ pick, close }: { pick: (id: string, name: string) => Promise<void>; close: () => void }) {
  const [list, setList] = useState<Drawings | null>(null);
  const [picked, setPicked] = useState(false);
  const dark = useColorScheme() === 'dark';
  const ink = { color: dark ? '#f3e6d0' : '#3b2a1a' };
  const read = useCallback(() => {
    setList(null);
    void drawings().then(setList);
  }, []);
  useEffect(read, [read]);

  const button = (label: string, press: () => void) => (
    <Pressable key={label} accessibilityRole="button" onPress={press} style={({ pressed }) => [styles.button, dark && styles.buttonDark, pressed && styles.pressed]}>
      <Text style={[styles.label, ink]}>{label}</Text>
    </Pressable>
  );
  const message = typeof list === 'string' ? TROUBLE[list] : list?.length === 0 ? 'You have no drawings yet. Create or join one in Doodly first.' : null;
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: dark ? '#17100b' : '#fdf6e3' }]}>
      <Text accessibilityRole="header" style={[styles.title, ink]}>
        Choose a drawing
      </Text>
      {(!list || picked) && <ActivityIndicator size="large" style={styles.gap} />}
      {message && <Text style={[styles.text, ink]}>{message}</Text>}
      {Array.isArray(list) && !picked && (
        <FlatList
          data={list}
          keyExtractor={(d) => d.id}
          renderItem={({ item }) =>
            button(item.name, () => {
              setPicked(true);
              void pick(item.id, item.name).catch(() => setPicked(false));
            })
          }
        />
      )}
      <View style={styles.gap}>
        {typeof list === 'string' && button('Try again', read)}
        {!picked && button('Cancel', close)}
      </View>
    </SafeAreaView>
  );
}

/** What Android opens when a widget is added, or changed by holding it. */
export function WidgetSetup({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const id = widgetInfo.widgetId;
  return (
    <SafeAreaProvider>
      <Chooser
        close={() => setResult('cancel')}
        pick={async (canvas, name) => {
          await choose(id, chosen(canvas, name));
          renderWidget(view(await refresh(id, false), widgetInfo));
          setResult('ok');
        }}
      />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 20 },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 16 },
  text: { fontSize: 16, lineHeight: 23 },
  gap: { marginTop: 16 },
  button: { minHeight: 52, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12, marginBottom: 10, borderRadius: 14, backgroundColor: '#ffffff' },
  buttonDark: { backgroundColor: '#2c2017' },
  pressed: { opacity: 0.6 },
  label: { fontSize: 17 },
});
