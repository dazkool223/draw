'use no memo';
import Constants from 'expo-constants';
import {
  FlexWidget,
  getWidgetInfo,
  ImageWidget,
  requestWidgetUpdate,
  requestWidgetUpdateById,
  TextWidget,
  type WidgetInfo,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget';
import { forget, load, refresh } from './widget-data';
import { target, WIDGET, words, type Saved } from './widget-rules';

const scheme = Constants.expoConfig!.scheme as string;

/** The picture on white paper, or a few words and what a tap does. */
export function view(saved: Saved, { widgetId, width, height }: WidgetInfo) {
  const uri = target(saved, widgetId, scheme);
  const tap = uri ? { clickAction: 'OPEN_URI', clickActionData: { uri } } : { clickAction: 'OPEN_APP' };
  const size = Math.max(1, Math.floor(Math.min(width, height)));
  const text = words(saved);
  return (
    <FlexWidget
      {...tap}
      accessibilityLabel={saved.png ? saved.name : `${text.title}. ${text.line}`}
      style={{
        width: 'match_parent',
        height: 'match_parent',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: saved.png ? '#ffffff' : '#fdf6e3',
        borderRadius: 20,
        overflow: 'hidden',
      }}
    >
      {saved.png ? (
        <ImageWidget image={`data:image/png;base64,${saved.png}`} imageWidth={size} imageHeight={size} />
      ) : (
        <FlexWidget style={{ alignItems: 'center', padding: 12 }}>
          <TextWidget text={text.title} maxLines={1} truncate="END" style={{ fontSize: 16, fontWeight: 'bold', color: '#3b2a1a', textAlign: 'center' }} />
          <TextWidget text={text.line} maxLines={3} style={{ fontSize: 13, color: '#5b4632', textAlign: 'center', marginTop: 4 }} />
        </FlexWidget>
      )}
    </FlexWidget>
  );
}

/** Called by Android, mostly while the app is closed. */
export async function onWidget({ widgetInfo, widgetAction, renderWidget }: WidgetTaskHandlerProps): Promise<void> {
  const id = widgetInfo.widgetId;
  if (widgetAction === 'WIDGET_DELETED') return forget(id);
  if (widgetAction === 'WIDGET_RESIZED' || widgetAction === 'WIDGET_CLICK') return renderWidget(view(await load(id), widgetInfo));
  renderWidget(view(await refresh(id, widgetAction === 'WIDGET_UPDATE'), widgetInfo));
}

export const refreshOne = (id: number): Promise<void> =>
  requestWidgetUpdateById({ widgetName: WIDGET, widgetId: id, renderWidget: async (info) => view(await refresh(id, false), info) });

/** Every widget, or only those that show one drawing. Never fails: the next check is at most 30 minutes away. */
export async function refreshWidgets(canvas?: string): Promise<void> {
  try {
    if (!canvas) return await requestWidgetUpdate({ widgetName: WIDGET, renderWidget: async (info) => view(await refresh(info.widgetId, false), info) });
    for (const { widgetId } of await getWidgetInfo(WIDGET)) if ((await load(widgetId)).canvas === canvas) await refreshOne(widgetId);
  } catch {
    // Nothing to tell anybody.
  }
}
