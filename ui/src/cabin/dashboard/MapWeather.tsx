import { useLive } from '../state/store'
import { useText } from '../state/text'
import { weatherSymbol } from './weather'
import { WeatherGlyph } from './WeatherGlyph'

/**
 * The game's weather as a small round chip on a map, beside the speed limit's sign (the phone's and the cab's): its
 * symbol alone, named for screen readers. Nothing while the weather isn't known.
 */
export function MapWeather({ className, size }: { className: string; size: number }) {
  const text = useText()
  const weather = useLive((state) => state.weather)
  // The hour only: a symbol turns from sun to moon on it, so the chip needn't redraw each sample.
  const hour = useLive((state) => (state.telemetry ? Math.floor(state.telemetry.gameTime / 60) : 12))
  if (!weather) return null
  const turning = weather.now !== weather.coming
  const name = turning ? text.weatherTurning[weather.coming] : text.weather[weather.now]
  return (
    <div className={className} role="img" aria-label={name}>
      <WeatherGlyph symbol={weatherSymbol(weather, hour * 60)} size={size} />
    </div>
  )
}
