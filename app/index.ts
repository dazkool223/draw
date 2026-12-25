import { registerRootComponent } from 'expo';
import { registerWidgetConfigurationScreen, registerWidgetTaskHandler } from 'react-native-android-widget';
import { App } from './src/app';
import { WidgetSetup } from './src/chooser';
import { onWidget } from './src/widget';

registerRootComponent(App);
registerWidgetTaskHandler(onWidget);
registerWidgetConfigurationScreen(WidgetSetup);
