import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, KeyboardAvoidingView, Linking, StyleSheet, useColorScheme, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import canvas from './canvas.json';
import { Chooser } from './chooser';
import { forBrowser, isCanvas, placeIn, readMessage, script, type ToCanvas } from './messages';
import { refreshOne, refreshWidgets } from './widget';
import { choose, getKey, setKey } from './widget-data';
import { chosen, widgetIn } from './widget-rules';

const config = Constants.expoConfig!;
/** The canvas's address. Its sign-in and unsent lines belong to it, and invite links are made with it. */
const page = config.extra!.page as string;
const source = { html: canvas.html, baseUrl: page };

/** The built-in canvas and nothing else. */
export function App() {
  const web = useRef<WebView<object>>(null);
  const ready = useRef(false);
  /** A place asked for before the canvas could take messages. */
  const waiting = useRef<string | null>(null);
  /** Goes up to start the canvas again, as when Android has stopped it to save memory. */
  const [run, setRun] = useState(0);
  /** The widget that is getting a drawing. */
  const [widget, setWidget] = useState<number | null>(null);
  const choosing = useRef(false);
  choosing.current = widget !== null;
  const dark = useColorScheme() === 'dark';

  const tell = useCallback((message: ToCanvas) => web.current?.injectJavaScript(script(message)), []);
  const open = useCallback(
    (link: string | null | undefined) => {
      const forWidget = widgetIn(link ?? null, config.scheme as string);
      if (forWidget !== null) return setWidget(forWidget);
      const hash = placeIn(link ?? null, config.scheme as string);
      if (!hash) return;
      setWidget(null);
      if (ready.current) tell({ type: 'open', hash });
      else waiting.current = hash;
    },
    [tell],
  );

  useEffect(() => {
    void Linking.getInitialURL().then(open);
    const links = Linking.addEventListener('url', (e) => open(e.url));
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (choosing.current) {
        setWidget(null);
        return true;
      }
      if (!ready.current) return false;
      tell({ type: 'back' });
      return true;
    });
    // What friends drew while the app was open is on the home screen when this person gets there.
    const state = AppState.addEventListener('change', (s) => s === 'background' && void refreshWidgets());
    void refreshWidgets();
    return () => {
      state.remove();
      links.remove();
      back.remove();
    };
  }, [open, tell]);

  const restart = () => {
    ready.current = false;
    setRun((n) => n + 1);
  };

  const heard = (text: string) => {
    const message = readMessage(text);
    if (message?.type === 'leave') BackHandler.exitApp();
    if (message?.type === 'picture') void refreshWidgets(message.canvas);
    if (message?.type === 'key') void setKey(message.key).then(() => refreshWidgets(), () => {});
    if (message?.type !== 'ready') return;
    ready.current = true;
    void getKey().then((key) => !key && tell({ type: 'need-key' }));
    if (waiting.current) tell({ type: 'open', hash: waiting.current });
    waiting.current = null;
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <SafeAreaView style={[styles.fill, { backgroundColor: dark ? '#17100b' : '#e6d3ae' }]}>
        <KeyboardAvoidingView style={styles.fill} behavior="padding">
          <WebView<object>
            key={run}
            ref={web}
            style={styles.canvas}
            source={source}
            // Needed for a page given as text. Going anywhere is refused below instead.
            originWhitelist={['*']}
            onShouldStartLoadWithRequest={({ url }) => {
              // A move within the canvas, which changes only what follows the #.
              if (url.startsWith(`${page}#`)) return true;
              if (forBrowser(url)) void Linking.openURL(url).catch(() => {});
              return false;
            }}
            // Android lets a page load after all when the app is too slow to refuse it.
            onLoadStart={({ nativeEvent }) => {
              if (!isCanvas(nativeEvent.url, page)) restart();
            }}
            onMessage={({ nativeEvent }) => {
              if (isCanvas(nativeEvent.url, page)) heard(nativeEvent.data);
            }}
            onRenderProcessGone={restart}
            setSupportMultipleWindows={false}
            allowFileAccess={false}
            mixedContentMode="never"
            overScrollMode="never"
            webviewDebuggingEnabled={__DEV__}
          />
        </KeyboardAvoidingView>
      </SafeAreaView>
      {widget !== null && (
        <View style={StyleSheet.absoluteFill}>
          <Chooser
            close={() => setWidget(null)}
            pick={async (id, name) => {
              await choose(widget, chosen(id, name));
              await refreshOne(widget);
              setWidget(null);
              // Back to the home screen, where the widget is.
              BackHandler.exitApp();
            }}
          />
        </View>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  canvas: { flex: 1, backgroundColor: 'transparent' },
});
