; Cab Deck's own steps in Tauri's installer (`bundle.windows.nsis.installerHooks`, tauri.release.conf.json).
; Included before the installer's languages, so its words are picked by $LANGUAGE as it runs.

!include LogicLib.nsh

; The WebView2 Runtime's id with EdgeUpdate (the installer's own `WEBVIEW2APPGUID`, defined after this file;
; a test gives another, one no PC has).
!ifndef CABDECK_WEBVIEW2
  !define CABDECK_WEBVIEW2 "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!endif
; Ours, so the installer's own registers stay as they were.
Var CabDeckWebView2
Var CabDeckMessage
Var CabDeckVersion
Var CabDeckChannel
Var CabDeckGuid

; Edge's preview channels, which WebView2 also runs on when the Runtime isn't there: Beta, Dev, Canary.
!define CABDECK_EDGE_BETA "{2CD8A007-E189-409D-A2C8-9AF4EF3C72AA}"
!define CABDECK_EDGE_DEV "{0D50BFEC-CD6A-4F9A-964C-C7416E3ACB10}"
!define CABDECK_EDGE_CANARY "{65C35B14-6C1D-4122-AC46-7148CC9D6497}"
!define CABDECK_WEBVIEW2_PAGE "https://developer.microsoft.com/microsoft-edge/webview2/"

; Whether WebView2 can run here, in $CabDeckWebView2 ("found", or empty): the Runtime's version as
; EdgeUpdate registers it (for the machine, else for this user) with its program in that version's folder, or
; one of Edge's preview channels registered. The registry alone isn't enough: a PC whose WebView2 files were taken away (by a tool
; removing Edge) keeps its entry, which the installer's own WebView2 step takes as installed (a player's PC,
; 2026-10-24: Cab Deck then stopped as it started, "failed to create webview", 0x80070002).
Function CabDeckFindWebView2
  StrCpy $CabDeckWebView2 ""
  ; Where the Runtime registers for the machine: WOW6432Node on 64-bit Windows, named here, as the installer reads
  ; the 64-bit view (Tauri's .onInit sets it; the plain path alone found it on no PC, 2.1.0), else 32-bit
  ; Windows' own.
  ReadRegStr $CabDeckVersion HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${CABDECK_WEBVIEW2}" "pv"
  ${If} $CabDeckVersion == ""
    ReadRegStr $CabDeckVersion HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${CABDECK_WEBVIEW2}" "pv"
  ${EndIf}
  ${If} $CabDeckVersion != ""
  ${AndIf} ${FileExists} "$PROGRAMFILES32\Microsoft\EdgeWebView\Application\$CabDeckVersion\msedgewebview2.exe"
    StrCpy $CabDeckWebView2 "found"
    Return
  ${EndIf}
  ReadRegStr $CabDeckVersion HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${CABDECK_WEBVIEW2}" "pv"
  ${If} $CabDeckVersion != ""
  ${AndIf} ${FileExists} "$LOCALAPPDATA\Microsoft\EdgeWebView\Application\$CabDeckVersion\msedgewebview2.exe"
    StrCpy $CabDeckWebView2 "found"
    Return
  ${EndIf}
  ${ForEach} $CabDeckChannel 1 3 + 1
    ${If} $CabDeckChannel = 1
      StrCpy $CabDeckGuid "${CABDECK_EDGE_BETA}"
    ${ElseIf} $CabDeckChannel = 2
      StrCpy $CabDeckGuid "${CABDECK_EDGE_DEV}"
    ${Else}
      StrCpy $CabDeckGuid "${CABDECK_EDGE_CANARY}"
    ${EndIf}
    ReadRegStr $CabDeckVersion HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$CabDeckGuid" "pv"
    ${If} $CabDeckVersion == ""
      ReadRegStr $CabDeckVersion HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\$CabDeckGuid" "pv"
    ${EndIf}
    ${If} $CabDeckVersion == ""
      ReadRegStr $CabDeckVersion HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\$CabDeckGuid" "pv"
    ${EndIf}
    ${If} $CabDeckVersion != ""
    ${AndIf} $CabDeckVersion != "0.0.0.0"
      StrCpy $CabDeckWebView2 "found"
      Return
    ${EndIf}
  ${Next}
FunctionEnd

; The message when it can't, in $CabDeckMessage, in the installer's language (English for one not here).
Function CabDeckWebView2Message
  ${Select} $LANGUAGE
    ${Case} 1055 ; Turkish
      StrCpy $CabDeckMessage "Cab Deck için Microsoft Edge WebView2 Runtime gerekiyor; bu bilgisayarda çalışmıyor (eksik ya da bozuk). Microsoft'un sayfasından kurun, sonra Cab Deck kurulumunu yeniden çalıştırın.$\n$\nMicrosoft'un sayfası şimdi açılsın mı?"
    ${Case} 1031 ; German
      StrCpy $CabDeckMessage "Cab Deck braucht die Microsoft Edge WebView2 Runtime, und sie funktioniert auf diesem PC nicht (sie fehlt oder ist beschädigt). Installiere sie von Microsofts Seite und starte danach das Cab Deck-Setup erneut.$\n$\nMicrosofts Seite jetzt öffnen?"
    ${Case} 1036 ; French
      StrCpy $CabDeckMessage "Cab Deck a besoin de Microsoft Edge WebView2 Runtime, qui ne fonctionne pas sur ce PC (absent ou endommagé). Installez-le depuis la page de Microsoft, puis relancez l’installation de Cab Deck.$\n$\nOuvrir la page de Microsoft maintenant ?"
    ${Case} 1034 ; Spanish
      StrCpy $CabDeckMessage "Cab Deck necesita Microsoft Edge WebView2 Runtime, que no funciona en este PC (falta o está dañado). Instálalo desde la página de Microsoft y vuelve a ejecutar la instalación de Cab Deck.$\n$\n¿Abrir ahora la página de Microsoft?"
    ${Case} 3082 ; Spanish (international)
      StrCpy $CabDeckMessage "Cab Deck necesita Microsoft Edge WebView2 Runtime, que no funciona en este PC (falta o está dañado). Instálalo desde la página de Microsoft y vuelve a ejecutar la instalación de Cab Deck.$\n$\n¿Abrir ahora la página de Microsoft?"
    ${Case} 1040 ; Italian
      StrCpy $CabDeckMessage "Cab Deck ha bisogno di Microsoft Edge WebView2 Runtime, che su questo PC non funziona (manca o è danneggiato). Installalo dalla pagina di Microsoft, poi avvia di nuovo l’installazione di Cab Deck.$\n$\nAprire ora la pagina di Microsoft?"
    ${Case} 1046 ; Portuguese (Brazil)
      StrCpy $CabDeckMessage "O Cab Deck precisa do Microsoft Edge WebView2 Runtime, que não está funcionando neste PC (ausente ou danificado). Instale-o pela página da Microsoft e execute a instalação do Cab Deck novamente.$\n$\nAbrir a página da Microsoft agora?"
    ${Case} 2070 ; Portuguese
      StrCpy $CabDeckMessage "O Cab Deck precisa do Microsoft Edge WebView2 Runtime, que não está a funcionar neste PC (em falta ou danificado). Instale-o a partir da página da Microsoft e execute novamente a instalação do Cab Deck.$\n$\nAbrir agora a página da Microsoft?"
    ${Case} 1043 ; Dutch
      StrCpy $CabDeckMessage "Cab Deck heeft Microsoft Edge WebView2 Runtime nodig, en die werkt niet op deze pc (ontbreekt of is beschadigd). Installeer het via de pagina van Microsoft en start daarna de installatie van Cab Deck opnieuw.$\n$\nDe pagina van Microsoft nu openen?"
    ${Case} 1045 ; Polish
      StrCpy $CabDeckMessage "Cab Deck potrzebuje Microsoft Edge WebView2 Runtime, który nie działa na tym komputerze (brak go lub jest uszkodzony). Zainstaluj go ze strony Microsoftu, a potem uruchom instalację Cab Deck ponownie.$\n$\nOtworzyć teraz stronę Microsoftu?"
    ${Case} 1049 ; Russian
      StrCpy $CabDeckMessage "Cab Deck нужен Microsoft Edge WebView2 Runtime, а на этом компьютере он не работает (отсутствует или повреждён). Установите его со страницы Microsoft, затем снова запустите установку Cab Deck.$\n$\nОткрыть страницу Microsoft сейчас?"
    ${Case} 1058 ; Ukrainian
      StrCpy $CabDeckMessage "Cab Deck потрібен Microsoft Edge WebView2 Runtime, але на цьому комп’ютері він не працює (відсутній або пошкоджений). Встановіть його зі сторінки Microsoft, потім знову запустіть встановлення Cab Deck.$\n$\nВідкрити сторінку Microsoft зараз?"
    ${Case} 1029 ; Czech
      StrCpy $CabDeckMessage "Cab Deck potřebuje Microsoft Edge WebView2 Runtime, který na tomto počítači nefunguje (chybí nebo je poškozený). Nainstalujte ho ze stránky Microsoftu a pak spusťte instalaci Cab Deck znovu.$\n$\nOtevřít stránku Microsoftu?"
    ${Case} 1051 ; Slovak
      StrCpy $CabDeckMessage "Cab Deck potrebuje Microsoft Edge WebView2 Runtime, ktorý na tomto počítači nefunguje (chýba alebo je poškodený). Nainštalujte ho zo stránky Microsoftu a potom znova spustite inštaláciu Cab Deck.$\n$\nOtvoriť stránku Microsoftu?"
    ${Case} 1026 ; Bulgarian
      StrCpy $CabDeckMessage "Cab Deck се нуждае от Microsoft Edge WebView2 Runtime, който не работи на този компютър (липсва или е повреден). Инсталирайте го от страницата на Microsoft и след това стартирайте инсталацията на Cab Deck отново.$\n$\nДа се отвори ли страницата на Microsoft сега?"
    ${Case} 1050 ; Croatian
      StrCpy $CabDeckMessage "Cab Deck treba Microsoft Edge WebView2 Runtime, a on na ovom računalu ne radi (nedostaje ili je oštećen). Instalirajte ga sa stranice Microsofta, zatim ponovno pokrenite instalaciju Cab Decka.$\n$\nOtvoriti Microsoftovu stranicu sada?"
    ${Case} 1060 ; Slovenian
      StrCpy $CabDeckMessage "Cab Deck potrebuje Microsoft Edge WebView2 Runtime, ki v tem računalniku ne deluje (manjka ali je poškodovan). Namestite ga s strani Microsofta in nato znova zaženite namestitev Cab Decka.$\n$\nŽelite zdaj odpreti Microsoftovo stran?"
    ${Case} 3098 ; Serbian (Cyrillic)
      StrCpy $CabDeckMessage "Cab Deck-у је потребан Microsoft Edge WebView2 Runtime, а на овом рачунару не ради (недостаје или је оштећен). Инсталирајте га са Microsoft-ове странице, па поново покрените инсталацију Cab Deck-а.$\n$\nОтворити Microsoft-ову страницу сада?"
    ${Case} 2074 ; Serbian (Latin)
      StrCpy $CabDeckMessage "Cab Deck-u je potreban Microsoft Edge WebView2 Runtime, a na ovom računaru ne radi (nedostaje ili je oštećen). Instalirajte ga sa Microsoft-ove stranice, pa ponovo pokrenite instalaciju Cab Deck-a.$\n$\nOtvoriti Microsoft-ovu stranicu sada?"
    ${Case} 1071 ; Macedonian
      StrCpy $CabDeckMessage "На Cab Deck му треба Microsoft Edge WebView2 Runtime, а на овој компјутер не работи (недостасува или е оштетен). Инсталирајте го од страницата на Microsoft, па повторно стартувајте ја инсталацијата на Cab Deck.$\n$\nДа се отвори ли страницата на Microsoft сега?"
    ${Case} 1030 ; Danish
      StrCpy $CabDeckMessage "Cab Deck skal bruge Microsoft Edge WebView2 Runtime, og den virker ikke på denne pc (den mangler eller er beskadiget). Installer den fra Microsofts side, og kør derefter Cab Decks installation igen.$\n$\nÅbn Microsofts side nu?"
    ${Case} 1053 ; Swedish
      StrCpy $CabDeckMessage "Cab Deck behöver Microsoft Edge WebView2 Runtime, och den fungerar inte på den här datorn (saknas eller är skadad). Installera den från Microsofts sida och kör sedan Cab Decks installation igen.$\n$\nÖppna Microsofts sida nu?"
    ${Case} 1044 ; Norwegian
      StrCpy $CabDeckMessage "Cab Deck trenger Microsoft Edge WebView2 Runtime, og den virker ikke på denne PC-en (mangler eller er skadet). Installer den fra Microsofts side, og kjør deretter Cab Decks installasjon på nytt.$\n$\nÅpne Microsofts side nå?"
    ${Case} 1035 ; Finnish
      StrCpy $CabDeckMessage "Cab Deck tarvitsee Microsoft Edge WebView2 Runtimen, joka ei toimi tässä tietokoneessa (puuttuu tai on vioittunut). Asenna se Microsoftin sivulta ja suorita sitten Cab Deckin asennus uudelleen.$\n$\nAvataanko Microsoftin sivu nyt?"
    ${Case} 1061 ; Estonian
      StrCpy $CabDeckMessage "Cab Deck vajab Microsoft Edge WebView2 Runtime’i, mis selles arvutis ei tööta (puudub või on kahjustatud). Paigalda see Microsofti lehelt ja käivita seejärel Cab Deck paigaldus uuesti.$\n$\nKas avada Microsofti leht kohe?"
    ${Case} 1062 ; Latvian
      StrCpy $CabDeckMessage "Cab Deck nepieciešams Microsoft Edge WebView2 Runtime, bet šajā datorā tas nedarbojas (trūkst vai ir bojāts). Instalējiet to no Microsoft lapas un pēc tam vēlreiz palaidiet Cab Deck instalēšanu.$\n$\nVai atvērt Microsoft lapu tagad?"
    ${Case} 1063 ; Lithuanian
      StrCpy $CabDeckMessage "Cab Deck reikia Microsoft Edge WebView2 Runtime, bet šiame kompiuteryje jis neveikia (jo nėra arba jis sugadintas). Įdiekite jį iš Microsoft puslapio, tada vėl paleiskite Cab Deck diegimą.$\n$\nAtidaryti Microsoft puslapį dabar?"
    ${Case} 1038 ; Hungarian
      StrCpy $CabDeckMessage "A Cab Deckhez Microsoft Edge WebView2 Runtime kell, ami ezen a gépen nem működik (hiányzik vagy sérült). Telepítse a Microsoft oldaláról, majd futtassa újra a Cab Deck telepítőjét.$\n$\nMegnyitja most a Microsoft oldalát?"
    ${Case} 1048 ; Romanian
      StrCpy $CabDeckMessage "Cab Deck are nevoie de Microsoft Edge WebView2 Runtime, care nu funcționează pe acest PC (lipsește sau este deteriorat). Instalați-l de pe pagina Microsoft, apoi rulați din nou instalarea Cab Deck.$\n$\nDeschideți acum pagina Microsoft?"
    ${Case} 1032 ; Greek
      StrCpy $CabDeckMessage "Το Cab Deck χρειάζεται το Microsoft Edge WebView2 Runtime, που δεν λειτουργεί σε αυτόν τον υπολογιστή (λείπει ή είναι κατεστραμμένο). Εγκαταστήστε το από τη σελίδα της Microsoft και μετά εκτελέστε ξανά την εγκατάσταση του Cab Deck.$\n$\nΆνοιγμα της σελίδας της Microsoft τώρα;"
    ${Case} 1027 ; Catalan
      StrCpy $CabDeckMessage "El Cab Deck necessita el Microsoft Edge WebView2 Runtime, que no funciona en aquest PC (hi falta o està malmès). Instal·la’l des de la pàgina de Microsoft i torna a executar la instal·lació del Cab Deck.$\n$\nVols obrir ara la pàgina de Microsoft?"
    ${Case} 1069 ; Basque
      StrCpy $CabDeckMessage "Cab Deck-ek Microsoft Edge WebView2 Runtime behar du, eta ordenagailu honetan ez dabil (falta da edo hondatuta dago). Instalatu Microsoft-en orritik, eta exekutatu berriro Cab Deck-en instalazioa.$\n$\nMicrosoft-en orria orain ireki?"
    ${Case} 1110 ; Galician
      StrCpy $CabDeckMessage "Cab Deck necesita Microsoft Edge WebView2 Runtime, que non funciona neste PC (falta ou está danado). Instálao desde a páxina de Microsoft e volve executar a instalación de Cab Deck.$\n$\nAbrir agora a páxina de Microsoft?"
    ${Case} 1079 ; Georgian
      StrCpy $CabDeckMessage "Cab Deck-ს სჭირდება Microsoft Edge WebView2 Runtime, რომელიც ამ კომპიუტერზე არ მუშაობს (აკლია ან დაზიანებულია). დააინსტალირეთ Microsoft-ის გვერდიდან და შემდეგ თავიდან გაუშვით Cab Deck-ის ინსტალაცია.$\n$\nგაიხსნას Microsoft-ის გვერდი ახლა?"
    ${Case} 1041 ; Japanese
      StrCpy $CabDeckMessage "Cab Deck には Microsoft Edge WebView2 Runtime が必要ですが、この PC では動作していません（見つからないか、壊れています）。Microsoft のページからインストールしてから、Cab Deck のセットアップをもう一度実行してください。$\n$\nMicrosoft のページを今すぐ開きますか？"
    ${Case} 1042 ; Korean
      StrCpy $CabDeckMessage "Cab Deck에는 Microsoft Edge WebView2 Runtime이 필요하지만 이 PC에서 작동하지 않습니다(없거나 손상됨). Microsoft 페이지에서 설치한 다음 Cab Deck 설치를 다시 실행하세요.$\n$\n지금 Microsoft 페이지를 열까요?"
    ${Case} 2052 ; Chinese (Simplified)
      StrCpy $CabDeckMessage "Cab Deck 需要 Microsoft Edge WebView2 Runtime，但它在这台电脑上无法运行（缺失或已损坏）。请从 Microsoft 的页面安装它，然后重新运行 Cab Deck 安装程序。$\n$\n现在打开 Microsoft 的页面吗？"
    ${Case} 1028 ; Chinese (Traditional)
      StrCpy $CabDeckMessage "Cab Deck 需要 Microsoft Edge WebView2 Runtime，但它在這台電腦上無法執行（缺少或已損毀）。請從 Microsoft 的網頁安裝，然後重新執行 Cab Deck 安裝程式。$\n$\n現在開啟 Microsoft 的網頁嗎？"
    ${Case} 1066 ; Vietnamese
      StrCpy $CabDeckMessage "Cab Deck cần Microsoft Edge WebView2 Runtime, nhưng nó không chạy trên máy tính này (bị thiếu hoặc bị hỏng). Hãy cài đặt từ trang của Microsoft, rồi chạy lại trình cài đặt Cab Deck.$\n$\nMở trang của Microsoft ngay bây giờ?"
    ${CaseElse}
      StrCpy $CabDeckMessage "Cab Deck needs Microsoft Edge WebView2 Runtime, and it isn't working on this PC (it's missing or damaged). Install it from Microsoft's page, then run Cab Deck's setup again.$\n$\nOpen Microsoft's page now?"
  ${EndSelect}
FunctionEnd

; Setup survives a process holding Cab Deck's program files (WestPlay's #86: an AMD driver service held the exe, so
; Tauri's own "close the app" step (Restart Manager) failed with "Failed to kill", for an update and a manual
; reinstall alike). Two steps, inlined where used so the installer and the uninstaller each get their own copy
; (an uninstaller can only call functions named `un.`): close Cab Deck's own programs by name, then move the
; program files aside, which Windows allows even for a file that is loaded (it only refuses to overwrite or delete
; it). The new files then go in under the old names; Cab Deck deletes the `.old` ones at its next start
; (remove_install_leftovers in app/src/main.rs: setup asks Windows for nothing at a restart). Both run before
; Tauri's CheckIfAppIsRunning.
;
; Closes `exe` by name if it runs: asks first (Tauri's own, translated, question), without asking when silent or
; passive; Cancel stops setup. `find` is the test (its exit code), as nsExec can't search text. Names only, and
; its whole tree (/T: WebView2's processes), never another program.
!macro CabDeckCloseRunning exe
  ; (Both programs by their path in System32, not a search of the PATH; the extra outer quotes keep cmd.exe from
  ; stripping the first and last of the command's own.)
  nsExec::ExecToStack '"$SYSDIR\cmd.exe" /c ""$SYSDIR\tasklist.exe" /FI "IMAGENAME eq ${exe}" /NH | "$SYSDIR\find.exe" /I "${exe}""'
  Pop $0
  Pop $1
  ${If} $0 == 0
    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode <> 1
      nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $1
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$1" IDOK +2
      Abort
    ${EndIf}
    nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM "${exe}" /T /F'
    Pop $0
    Pop $1
    Sleep 1000
  ${EndIf}
!macroend

; Moves `$INSTDIR\file` out of the way, under `.old` (or `.old-<tick count>` when that name is itself held). It is
; left there: Cab Deck deletes it at its next start. Nothing there: nothing done.
!macro CabDeckMoveAside file
  ${If} ${FileExists} "$INSTDIR\${file}"
    Delete "$INSTDIR\${file}.old"
    ${If} ${FileExists} "$INSTDIR\${file}.old"
      System::Call 'kernel32::GetTickCount() i .r0'
      StrCpy $0 "$INSTDIR\${file}.old-$0"
    ${Else}
      StrCpy $0 "$INSTDIR\${file}.old"
    ${EndIf}
    Rename "$INSTDIR\${file}" "$0"
  ${EndIf}
!macroend

!macro CabDeckFreeProgramFiles
  !insertmacro CabDeckCloseRunning "${MAINBINARYNAME}.exe"
  !insertmacro CabDeckCloseRunning "cabdeck-maps.exe"
  !insertmacro CabDeckMoveAside "${MAINBINARYNAME}.exe"
  !insertmacro CabDeckMoveAside "cabdeck-maps.exe"
  !insertmacro CabDeckMoveAside "cabdeck-probe.exe"
  ; An install from before the programs were renamed (haulnav.exe and its map builder and probe): Tauri's own
  ; check looks for the new name only, so a running install of the old name would hold its files through the update.
  !insertmacro CabDeckCloseRunning "haulnav.exe"
  !insertmacro CabDeckCloseRunning "haulnav-maps.exe"
  !insertmacro CabDeckMoveAside "haulnav.exe"
  !insertmacro CabDeckMoveAside "haulnav-maps.exe"
  !insertmacro CabDeckMoveAside "haulnav-probe.exe"
!macroend

; An install of Haulnav's (the product's name before it was Cab Deck: its own install folder, its own uninstall
; entry) is taken away, now that this one installs under the new name; two would sit side by side otherwise, each
; with its shortcuts. Nothing there (the usual: a first install): nothing done. In this order:
;   1. its running program is asked to close (taskkill, no /F), waited for up to 10 s, then ended;
;   2. its data folders are renamed to ours (`app.haulnav` -> `app.cabdeck`, in %APPDATA% and %LOCALAPPDATA%), when
;      ours are not there yet: the settings, sign-ins and maps come over, and the old uninstaller can't take them;
;   3. its uninstaller runs quietly where it is (`_?=` keeps it from copying itself away, so it can be waited for),
;      and is deleted with its folder and registry keys.
; Only registers and `$SYSDIR`/`$LOCALAPPDATA`/`$APPDATA` are used: the installer's own variables (`$INSTDIR`,
; `$UpdateMode`, `${MAINBINARYNAME}`) are defined after this file is read, and a function body is read now.
Function CabDeckRemoveHaulnav
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  ; $0: the old uninstaller's command (empty: no old install).
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Haulnav" "UninstallString"
  ${If} $0 == ""
    Goto done
  ${EndIf}
  ; $1: the path of its uninstaller, without the quotes the command has.
  StrCpy $1 $0
  StrCpy $2 $1 1
  ${If} $2 == '"'
    StrCpy $1 $1 "" 1
  ${EndIf}
  StrLen $2 $1
  IntOp $2 $2 - 1
  StrCpy $3 $1 1 $2
  ${If} $3 == '"'
    StrCpy $1 $1 $2
  ${EndIf}
  ; $2: its folder: where its install key says (the key's default value), else the uninstaller's own folder.
  ReadRegStr $2 HKCU "Software\Haulnav\Haulnav" ""
  ${If} $2 == ""
    StrLen $3 $1
    ${DoWhile} $3 > 0
      IntOp $3 $3 - 1
      StrCpy $4 $1 1 $3
      ${If} $4 == "\"
        StrCpy $2 $1 $3
        ${ExitDo}
      ${EndIf}
    ${Loop}
  ${EndIf}
  ${If} $2 == ""
    Goto done
  ${EndIf}

  ; 1. Closed politely, waited for (20 x 0.5 s), then ended.
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM haulnav.exe /T'
  Pop $3
  Pop $4
  StrCpy $3 0
  ${DoWhile} $3 < 20
    nsExec::ExecToStack '"$SYSDIR\cmd.exe" /c ""$SYSDIR\tasklist.exe" /FI "IMAGENAME eq haulnav.exe" /NH | "$SYSDIR\find.exe" /I "haulnav.exe""'
    Pop $4
    Pop $0
    ${If} $4 != 0
      ${ExitDo}
    ${EndIf}
    Sleep 500
    IntOp $3 $3 + 1
  ${Loop}
  ${If} $4 == 0
    nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM haulnav.exe /T /F'
    Pop $3
    Pop $4
  ${EndIf}
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /IM haulnav-maps.exe /T /F'
  Pop $3
  Pop $4
  Sleep 500

  ; 2. The data folders, before the old uninstaller can offer to delete them.
  ${If} ${FileExists} "$LOCALAPPDATA\app.haulnav"
  ${AndIfNot} ${FileExists} "$LOCALAPPDATA\app.cabdeck"
    Rename "$LOCALAPPDATA\app.haulnav" "$LOCALAPPDATA\app.cabdeck"
  ${EndIf}
  ${If} ${FileExists} "$APPDATA\app.haulnav"
  ${AndIfNot} ${FileExists} "$APPDATA\app.cabdeck"
    Rename "$APPDATA\app.haulnav" "$APPDATA\app.cabdeck"
  ${EndIf}

  ; 3. The old uninstaller, quietly, where it is; then what it leaves.
  ${If} ${FileExists} "$1"
    ExecWait '"$1" /S _?=$2'
    Delete "$1"
  ${EndIf}
  ; The folder only when it is Haulnav's own (a name ending in \Haulnav), so a stray key can never point this at
  ; anything else.
  StrCpy $3 $2 8 -8
  ${If} $3 == "\Haulnav"
    RMDir /r "$2"
  ${Else}
    RMDir "$2"
  ${EndIf}
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Haulnav"
  DeleteRegKey HKCU "Software\Haulnav\Haulnav"
  DeleteRegKey /ifempty HKCU "Software\Haulnav"
  done:
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Before anything is installed: Cab Deck's windows are WebView2's, so with no WebView2 that can run it can't
; start at all. Setup then says so, offers Microsoft's page, and stops (owner 2026-10-24: "so it does not
; continue to install"). Silent, it stops without asking. Then the program files are freed (above).
!macro NSIS_HOOK_PREINSTALL
  Call CabDeckFindWebView2
  ${If} $CabDeckWebView2 == ""
    Call CabDeckWebView2Message
    MessageBox MB_ICONSTOP|MB_YESNO "$CabDeckMessage" /SD IDNO IDNO +2
    ExecShell "open" "${CABDECK_WEBVIEW2_PAGE}"
    Abort "WebView2 Runtime: missing or damaged"
  ${EndIf}
  ; Then, with WebView2 there to run it, an install under the old name goes, its data kept.
  Call CabDeckRemoveHaulnav
  !insertmacro CabDeckFreeProgramFiles
!macroend

; The uninstaller (also the one an update runs first) frees them the same way, before Tauri's own check.
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CabDeckFreeProgramFiles
!macroend

; Windows Firewall: phones reach Cab Deck's phone server (crates/host/src/firewall.rs) only through two rules: one
; for home ("Private") networks, one for Tailscale's addresses on any profile (Windows usually puts Tailscale's
; adapter in Public). This installs per user, so Windows asks once (the ExecShellWait "runas" prompt) for the admin
; step. Said no, or silent: the install still succeeds, and the app's "Allow" button makes the same rules later.
;
; A manual install (not silent, not passive, not an update) starts the installed program as administrator with the
; flag the button uses: that deletes both rules (and any a program of this name left under another path, which an
; old install's stale rule would be) and adds both again, every time, from the one place that knows their words
; (firewall.rs). An update (passive, $UpdateMode) never asks, even with a rule missing (the player said no, or removed
; it): a prompt every update would be the installer nagging, and the button is there.
!define CABDECK_FW_RULE "Cab Deck phone (home network)"
!define CABDECK_FW_RULE_TAILSCALE "Cab Deck phone (Tailscale)"

!macro NSIS_HOOK_POSTINSTALL
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} $UpdateMode <> 1
    ExecShellWait "runas" "$INSTDIR\${MAINBINARYNAME}.exe" "--allow-phone-firewall" SW_HIDE
  ${EndIf}
!macroend

; An update runs the old uninstaller first ($UpdateMode 1): the rules stay, so the new version doesn't ask again.
; Each rule is looked for first (`show rule` needs no admin), so an uninstall asks only for one that is there.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="${CABDECK_FW_RULE}"'
    Pop $0
    Pop $1
    ${If} $0 == 0
    ${AndIfNot} ${Silent}
      ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="${CABDECK_FW_RULE}"' SW_HIDE
    ${EndIf}
    nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="${CABDECK_FW_RULE_TAILSCALE}"'
    Pop $0
    Pop $1
    ${If} $0 == 0
    ${AndIfNot} ${Silent}
      ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="${CABDECK_FW_RULE_TAILSCALE}"' SW_HIDE
    ${EndIf}
  ${EndIf}
!macroend
