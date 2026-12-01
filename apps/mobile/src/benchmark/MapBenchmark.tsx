import { Platform } from 'react-native';

// Keep platform-specific native APIs out of Expo Router's route file discovery.
const Implementation =
  Platform.OS === 'web'
    ? require('./MapBenchmark.web').default
    : require('./MapBenchmark.native').default;

export default function MapBenchmark() {
  return <Implementation />;
}
