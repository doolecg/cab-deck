/** The map's colours (the companion's Map page; the host's `MapColours`). */
export type MapColours = 'road' | 'classic'

/** What the map shows while driving (the host's `DriveLook`). */
export type DriveLook = 'clean' | 'detailed'

export const toMapColours = (value: unknown): MapColours => (value === 'classic' ? 'classic' : 'road')

export const toDriveLook = (value: unknown): DriveLook => (value === 'clean' ? 'clean' : 'detailed')
