# Fails (exit 1) when a name of Cab Deck's earlier self, "haulnav" in any case, turns up in the repository outside
# the list below. After the deep rename (docs/design/08-deep-rename.md) every remaining "haulnav" is one of a few
# deliberate things, so a new one is a name that slipped in (or a new deliberate thing, to be added here with its
# reason). Run it from anywhere inside the repository: `powershell -File scripts/check-names.ps1`.

$ErrorActionPreference = 'Stop'
Set-Location (git rev-parse --show-toplevel)

# Whole files that are history or the old names themselves.
$allowedFiles = @(
    '^CHANGELOG\.md$',                          # what each release said, as it said it
    '^docs/design/',                            # design notes, written when it was still Haulnav
    '^docs/next-steps\.md$',                    # where things stand: says what was renamed and what was not
    '^docs/cabdeck-plan\.html$',                # the original plan, a historical page
    '^docs/cabdeck-map-look\.html$',            # its companion page
    '^docs/logo/tools/make_logo\.py$',          # a path on the author's PC (the folder is renamed by hand)
    '^crates/shared/src/legacy\.rs$',           # the one place that spells the old names the app cleans up
    '^crates/setup/src/migrate\.rs$',           # moves the old folders: its tests build them under the old names
    '^ui/src/shared/storageMigration\.ts$',     # the old storage keys it moves
    '^ui/src/shared/storageMigration\.test\.ts$',
    '^scripts/check-names\.ps1$'                # this list
)

# Tokens that may appear anywhere, each with why. A line is clean once these are taken out of it.
$allowedTokens = @(
    # What a player's saves and profiles refer to: the mod's own names (its display name is already Cab Deck).
    'haulnav(_ats)?\.scs(\.partial)?', '_nameless\.haulnav\.\w+', 'haulnav\.(cab|screen|parking)\b',
    'material/ui/haulnav', 'haulnav_tablet\w*', 'addon_hookup_storage\.haulnav(\.sii)?', 'haulnav_(computers|scania)_\w+',
    'haulnav_extras\|Something', 'haulnav\|Haulnav', '\bis_haulnav\b', 'starts_with\("haulnav"\)', 'Some\("haulnav"\)',
    # The WebView2 virtual hosts: the origin owns a page's storage, sign-ins and permissions, so renaming one
    # would sign everybody out.
    'haulnav\.(cabin|maps|customize|music-covers|music|player|safari-tabs)\b',
    # The name's history, and what the Haulnav 1.2 mod copy was.
    'formerly Haulnav', 'Haulnav 1\.\d', 'Haulnav up to', "Haulnav's up to",
    # Tauri's product name and publisher, until the installer is renamed (an owner decision, docs/next-steps.md).
    '"productName": "Haulnav"', '"publisher": "Haulnav"',
    # The old programs and plugin, in the code and tests that clean them up (legacy.rs has the names).
    'haulnav(-probe|-maps)?\.(exe|dll)(\.old[-\w]*)?', 'Haulnav-Probe\.EXE\.OLD-7',
    # The old launch copies' key prefix, removed at start.
    'haulnav\.launchCopy\.'
)

$failed = $false
foreach ($line in (git grep -n -i -I haulnav)) {
    if ($line -notmatch '^([^:]+):(\d+):(.*)$') { continue }
    $file, $number, $text = $Matches[1], $Matches[2], $Matches[3]
    if ($allowedFiles | Where-Object { $file -match $_ }) { continue }
    $rest = $text
    foreach ($token in $allowedTokens) { $rest = $rest -replace $token, '' }
    if ($rest -match 'haulnav') {
        Write-Host "${file}:${number}: $($text.Trim())"
        $failed = $true
    }
}
if ($failed) {
    Write-Host ''
    Write-Host 'The lines above name Haulnav. Rename them (Cab Deck, cabdeck), or, if the old name is deliberate,'
    Write-Host 'add it to scripts/check-names.ps1 with its reason.'
    exit 1
}
Write-Host 'No new Haulnav names.'
