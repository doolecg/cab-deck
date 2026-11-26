; Haulnav's own steps in Tauri's installer (`bundle.windows.nsis.installerHooks`, tauri.release.conf.json).
; Included before the installer's languages, so its words are picked by $LANGUAGE as it runs.

!include LogicLib.nsh

; The WebView2 Runtime's id with EdgeUpdate (the installer's own `WEBVIEW2APPGUID`, defined after this file;
; a test gives another, one no PC has).
!ifndef HAULNAV_WEBVIEW2
  !define HAULNAV_WEBVIEW2 "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!endif
; Ours, so the installer's own registers stay as they were.
Var HaulnavWebView2
Var HaulnavMessage
Var HaulnavVersion
Var HaulnavChannel
Var HaulnavGuid

; Edge's preview channels, which WebView2 also runs on when the Runtime isn't there: Beta, Dev, Canary.
!define HAULNAV_EDGE_BETA "{2CD8A007-E189-409D-A2C8-9AF4EF3C72AA}"
!define HAULNAV_EDGE_DEV "{0D50BFEC-CD6A-4F9A-964C-C7416E3ACB10}"
!define HAULNAV_EDGE_CANARY "{65C35B14-6C1D-4122-AC46-7148CC9D6497}"
!define HAULNAV_WEBVIEW2_PAGE "https://developer.microsoft.com/microsoft-edge/webview2/"

; Whether WebView2 can run here, in $HaulnavWebView2 ("found", or empty): the Runtime's version as
; EdgeUpdate registers it (for the machine, else for this user) with its program in that version's folder, or
; one of Edge's preview channels registered. The registry alone isn't enough: a PC whose WebView2 files were taken away (by a tool
; removing Edge) keeps its entry, which the installer's own WebView2 step takes as installed (a player's PC,
; 2026-10-24: Haulnav then stopped as it started, "failed to create webview", 0x80070002).
Function HaulnavFindWebView2
  StrCpy $HaulnavWebView2 ""
  ; Where the Runtime registers for the machine: WOW6432Node on 64-bit Windows, named here, as the installer reads
  ; the 64-bit view (Tauri's .onInit sets it; the plain path alone found it on no PC, 2.1.0), else 32-bit
  ; Windows' own.
  ReadRegStr $HaulnavVersion HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${HAULNAV_WEBVIEW2}" "pv"
  ${If} $HaulnavVersion == ""
    ReadRegStr $HaulnavVersion HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${HAULNAV_WEBVIEW2}" "pv"
  ${EndIf}
  ${If} $HaulnavVersion != ""
  ${AndIf} ${FileExists} "$PROGRAMFILES32\Microsoft\EdgeWebView\Application\$HaulnavVersion\msedgewebview2.exe"
    StrCpy $HaulnavWebView2 "found"
    Return
  ${EndIf}
  ReadRegStr $HaulnavVersion HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${HAULNAV_WEBVIEW2}" "pv"
  ${If} $HaulnavVersion != ""
  ${AndIf} ${FileExists} "$LOCALAPPDATA\Microsoft\EdgeWebView\Application\$HaulnavVersion\msedgewebview2.exe"
    StrCpy $HaulnavWebView2 "found"
    Return
  ${EndIf}
  ${ForEach} $HaulnavChannel 1 3 + 1
    ${If} $HaulnavChannel = 1
      StrCpy $HaulnavGuid "${HAULNAV_EDGE_BETA}"
    ${ElseIf} $HaulnavChannel = 2
      StrCpy $HaulnavGuid "${HAULNAV_EDGE_DEV}"
    ${Else}
      StrCpy $HaulnavGuid "${HAULNAV_EDGE_CANARY}"
    ${EndIf}
    ReadRegStr $HaulnavVersion HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$HaulnavGuid" "pv"
    ${If} $HaulnavVersion == ""
      ReadRegStr $HaulnavVersion HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\$HaulnavGuid" "pv"
    ${EndIf}
    ${If} $HaulnavVersion == ""
      ReadRegStr $HaulnavVersion HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\$HaulnavGuid" "pv"
    ${EndIf}
    ${If} $HaulnavVersion != ""
    ${AndIf} $HaulnavVersion != "0.0.0.0"
      StrCpy $HaulnavWebView2 "found"
      Return
    ${EndIf}
  ${Next}
FunctionEnd

; The message when it can't, in $HaulnavMessage, in the installer's language (English for one not here).
Function HaulnavWebView2Message
  ${Select} $LANGUAGE
    ${Case} 1055 ; Turkish
      StrCpy $HaulnavMessage "Cab Deck için Microsoft Edge WebView2 Runtime gerekiyor; bu bilgisayarda çalışmıyor (eksik ya da bozuk). Microsoft'un sayfasından kurun, sonra Cab Deck kurulumunu yeniden çalıştırın.$\n$\nMicrosoft'un sayfası şimdi açılsın mı?"
    ${Case} 1031 ; German
      StrCpy $HaulnavMessage "Cab Deck braucht die Microsoft Edge WebView2 Runtime, und sie funktioniert auf diesem PC nicht (sie fehlt oder ist beschädigt). Installiere sie von Microsofts Seite und starte danach das Cab Deck-Setup erneut.$\n$\nMicrosofts Seite jetzt öffnen?"
    ${Case} 1036 ; French
      StrCpy $HaulnavMessage "Cab Deck a besoin de Microsoft Edge WebView2 Runtime, qui ne fonctionne pas sur ce PC (absent ou endommagé). Installez-le depuis la page de Microsoft, puis relancez l’installation de Cab Deck.$\n$\nOuvrir la page de Microsoft maintenant ?"
    ${Case} 1034 ; Spanish
      StrCpy $HaulnavMessage "Cab Deck necesita Microsoft Edge WebView2 Runtime, que no funciona en este PC (falta o está dañado). Instálalo desde la página de Microsoft y vuelve a ejecutar la instalación de Cab Deck.$\n$\n¿Abrir ahora la página de Microsoft?"
    ${Case} 3082 ; Spanish (international)
      StrCpy $HaulnavMessage "Cab Deck necesita Microsoft Edge WebView2 Runtime, que no funciona en este PC (falta o está dañado). Instálalo desde la página de Microsoft y vuelve a ejecutar la instalación de Cab Deck.$\n$\n¿Abrir ahora la página de Microsoft?"
    ${Case} 1040 ; Italian
      StrCpy $HaulnavMessage "Cab Deck ha bisogno di Microsoft Edge WebView2 Runtime, che su questo PC non funziona (manca o è danneggiato). Installalo dalla pagina di Microsoft, poi avvia di nuovo l’installazione di Cab Deck.$\n$\nAprire ora la pagina di Microsoft?"
    ${Case} 1046 ; Portuguese (Brazil)
      StrCpy $HaulnavMessage "O Cab Deck precisa do Microsoft Edge WebView2 Runtime, que não está funcionando neste PC (ausente ou danificado). Instale-o pela página da Microsoft e execute a instalação do Cab Deck novamente.$\n$\nAbrir a página da Microsoft agora?"
    ${Case} 2070 ; Portuguese
      StrCpy $HaulnavMessage "O Cab Deck precisa do Microsoft Edge WebView2 Runtime, que não está a funcionar neste PC (em falta ou danificado). Instale-o a partir da página da Microsoft e execute novamente a instalação do Cab Deck.$\n$\nAbrir agora a página da Microsoft?"
    ${Case} 1043 ; Dutch
      StrCpy $HaulnavMessage "Cab Deck heeft Microsoft Edge WebView2 Runtime nodig, en die werkt niet op deze pc (ontbreekt of is beschadigd). Installeer het via de pagina van Microsoft en start daarna de installatie van Cab Deck opnieuw.$\n$\nDe pagina van Microsoft nu openen?"
    ${Case} 1045 ; Polish
      StrCpy $HaulnavMessage "Cab Deck potrzebuje Microsoft Edge WebView2 Runtime, który nie działa na tym komputerze (brak go lub jest uszkodzony). Zainstaluj go ze strony Microsoftu, a potem uruchom instalację Cab Deck ponownie.$\n$\nOtworzyć teraz stronę Microsoftu?"
    ${Case} 1049 ; Russian
      StrCpy $HaulnavMessage "Cab Deck нужен Microsoft Edge WebView2 Runtime, а на этом компьютере он не работает (отсутствует или повреждён). Установите его со страницы Microsoft, затем снова запустите установку Cab Deck.$\n$\nОткрыть страницу Microsoft сейчас?"
    ${Case} 1058 ; Ukrainian
      StrCpy $HaulnavMessage "Cab Deck потрібен Microsoft Edge WebView2 Runtime, але на цьому комп’ютері він не працює (відсутній або пошкоджений). Встановіть його зі сторінки Microsoft, потім знову запустіть встановлення Cab Deck.$\n$\nВідкрити сторінку Microsoft зараз?"
    ${Case} 1029 ; Czech
      StrCpy $HaulnavMessage "Cab Deck potřebuje Microsoft Edge WebView2 Runtime, který na tomto počítači nefunguje (chybí nebo je poškozený). Nainstalujte ho ze stránky Microsoftu a pak spusťte instalaci Cab Deck znovu.$\n$\nOtevřít stránku Microsoftu?"
    ${Case} 1051 ; Slovak
      StrCpy $HaulnavMessage "Cab Deck potrebuje Microsoft Edge WebView2 Runtime, ktorý na tomto počítači nefunguje (chýba alebo je poškodený). Nainštalujte ho zo stránky Microsoftu a potom znova spustite inštaláciu Cab Deck.$\n$\nOtvoriť stránku Microsoftu?"
    ${Case} 1026 ; Bulgarian
      StrCpy $HaulnavMessage "Cab Deck се нуждае от Microsoft Edge WebView2 Runtime, който не работи на този компютър (липсва или е повреден). Инсталирайте го от страницата на Microsoft и след това стартирайте инсталацията на Cab Deck отново.$\n$\nДа се отвори ли страницата на Microsoft сега?"
    ${Case} 1050 ; Croatian
      StrCpy $HaulnavMessage "Cab Deck treba Microsoft Edge WebView2 Runtime, a on na ovom računalu ne radi (nedostaje ili je oštećen). Instalirajte ga sa stranice Microsofta, zatim ponovno pokrenite instalaciju Cab Decka.$\n$\nOtvoriti Microsoftovu stranicu sada?"
    ${Case} 1060 ; Slovenian
      StrCpy $HaulnavMessage "Cab Deck potrebuje Microsoft Edge WebView2 Runtime, ki v tem računalniku ne deluje (manjka ali je poškodovan). Namestite ga s strani Microsofta in nato znova zaženite namestitev Cab Decka.$\n$\nŽelite zdaj odpreti Microsoftovo stran?"
    ${Case} 3098 ; Serbian (Cyrillic)
      StrCpy $HaulnavMessage "Cab Deck-у је потребан Microsoft Edge WebView2 Runtime, а на овом рачунару не ради (недостаје или је оштећен). Инсталирајте га са Microsoft-ове странице, па поново покрените инсталацију Cab Deck-а.$\n$\nОтворити Microsoft-ову страницу сада?"
    ${Case} 2074 ; Serbian (Latin)
      StrCpy $HaulnavMessage "Cab Deck-u je potreban Microsoft Edge WebView2 Runtime, a na ovom računaru ne radi (nedostaje ili je oštećen). Instalirajte ga sa Microsoft-ove stranice, pa ponovo pokrenite instalaciju Cab Deck-a.$\n$\nOtvoriti Microsoft-ovu stranicu sada?"
    ${Case} 1071 ; Macedonian
      StrCpy $HaulnavMessage "На Cab Deck му треба Microsoft Edge WebView2 Runtime, а на овој компјутер не работи (недостасува или е оштетен). Инсталирајте го од страницата на Microsoft, па повторно стартувајте ја инсталацијата на Cab Deck.$\n$\nДа се отвори ли страницата на Microsoft сега?"
    ${Case} 1030 ; Danish
      StrCpy $HaulnavMessage "Cab Deck skal bruge Microsoft Edge WebView2 Runtime, og den virker ikke på denne pc (den mangler eller er beskadiget). Installer den fra Microsofts side, og kør derefter Cab Decks installation igen.$\n$\nÅbn Microsofts side nu?"
    ${Case} 1053 ; Swedish
      StrCpy $HaulnavMessage "Cab Deck behöver Microsoft Edge WebView2 Runtime, och den fungerar inte på den här datorn (saknas eller är skadad). Installera den från Microsofts sida och kör sedan Cab Decks installation igen.$\n$\nÖppna Microsofts sida nu?"
    ${Case} 1044 ; Norwegian
      StrCpy $HaulnavMessage "Cab Deck trenger Microsoft Edge WebView2 Runtime, og den virker ikke på denne PC-en (mangler eller er skadet). Installer den fra Microsofts side, og kjør deretter Cab Decks installasjon på nytt.$\n$\nÅpne Microsofts side nå?"
    ${Case} 1035 ; Finnish
      StrCpy $HaulnavMessage "Cab Deck tarvitsee Microsoft Edge WebView2 Runtimen, joka ei toimi tässä tietokoneessa (puuttuu tai on vioittunut). Asenna se Microsoftin sivulta ja suorita sitten Cab Deckin asennus uudelleen.$\n$\nAvataanko Microsoftin sivu nyt?"
    ${Case} 1061 ; Estonian
      StrCpy $HaulnavMessage "Cab Deck vajab Microsoft Edge WebView2 Runtime’i, mis selles arvutis ei tööta (puudub või on kahjustatud). Paigalda see Microsofti lehelt ja käivita seejärel Cab Deck paigaldus uuesti.$\n$\nKas avada Microsofti leht kohe?"
    ${Case} 1062 ; Latvian
      StrCpy $HaulnavMessage "Cab Deck nepieciešams Microsoft Edge WebView2 Runtime, bet šajā datorā tas nedarbojas (trūkst vai ir bojāts). Instalējiet to no Microsoft lapas un pēc tam vēlreiz palaidiet Cab Deck instalēšanu.$\n$\nVai atvērt Microsoft lapu tagad?"
    ${Case} 1063 ; Lithuanian
      StrCpy $HaulnavMessage "Cab Deck reikia Microsoft Edge WebView2 Runtime, bet šiame kompiuteryje jis neveikia (jo nėra arba jis sugadintas). Įdiekite jį iš Microsoft puslapio, tada vėl paleiskite Cab Deck diegimą.$\n$\nAtidaryti Microsoft puslapį dabar?"
    ${Case} 1038 ; Hungarian
      StrCpy $HaulnavMessage "A Cab Deckhez Microsoft Edge WebView2 Runtime kell, ami ezen a gépen nem működik (hiányzik vagy sérült). Telepítse a Microsoft oldaláról, majd futtassa újra a Cab Deck telepítőjét.$\n$\nMegnyitja most a Microsoft oldalát?"
    ${Case} 1048 ; Romanian
      StrCpy $HaulnavMessage "Cab Deck are nevoie de Microsoft Edge WebView2 Runtime, care nu funcționează pe acest PC (lipsește sau este deteriorat). Instalați-l de pe pagina Microsoft, apoi rulați din nou instalarea Cab Deck.$\n$\nDeschideți acum pagina Microsoft?"
    ${Case} 1032 ; Greek
      StrCpy $HaulnavMessage "Το Cab Deck χρειάζεται το Microsoft Edge WebView2 Runtime, που δεν λειτουργεί σε αυτόν τον υπολογιστή (λείπει ή είναι κατεστραμμένο). Εγκαταστήστε το από τη σελίδα της Microsoft και μετά εκτελέστε ξανά την εγκατάσταση του Cab Deck.$\n$\nΆνοιγμα της σελίδας της Microsoft τώρα;"
    ${Case} 1027 ; Catalan
      StrCpy $HaulnavMessage "El Cab Deck necessita el Microsoft Edge WebView2 Runtime, que no funciona en aquest PC (hi falta o està malmès). Instal·la’l des de la pàgina de Microsoft i torna a executar la instal·lació del Cab Deck.$\n$\nVols obrir ara la pàgina de Microsoft?"
    ${Case} 1069 ; Basque
      StrCpy $HaulnavMessage "Cab Deck-ek Microsoft Edge WebView2 Runtime behar du, eta ordenagailu honetan ez dabil (falta da edo hondatuta dago). Instalatu Microsoft-en orritik, eta exekutatu berriro Cab Deck-en instalazioa.$\n$\nMicrosoft-en orria orain ireki?"
    ${Case} 1110 ; Galician
      StrCpy $HaulnavMessage "Cab Deck necesita Microsoft Edge WebView2 Runtime, que non funciona neste PC (falta ou está danado). Instálao desde a páxina de Microsoft e volve executar a instalación de Cab Deck.$\n$\nAbrir agora a páxina de Microsoft?"
    ${Case} 1079 ; Georgian
      StrCpy $HaulnavMessage "Cab Deck-ს სჭირდება Microsoft Edge WebView2 Runtime, რომელიც ამ კომპიუტერზე არ მუშაობს (აკლია ან დაზიანებულია). დააინსტალირეთ Microsoft-ის გვერდიდან და შემდეგ თავიდან გაუშვით Cab Deck-ის ინსტალაცია.$\n$\nგაიხსნას Microsoft-ის გვერდი ახლა?"
    ${Case} 1041 ; Japanese
      StrCpy $HaulnavMessage "Cab Deck には Microsoft Edge WebView2 Runtime が必要ですが、この PC では動作していません（見つからないか、壊れています）。Microsoft のページからインストールしてから、Cab Deck のセットアップをもう一度実行してください。$\n$\nMicrosoft のページを今すぐ開きますか？"
    ${Case} 1042 ; Korean
      StrCpy $HaulnavMessage "Cab Deck에는 Microsoft Edge WebView2 Runtime이 필요하지만 이 PC에서 작동하지 않습니다(없거나 손상됨). Microsoft 페이지에서 설치한 다음 Cab Deck 설치를 다시 실행하세요.$\n$\n지금 Microsoft 페이지를 열까요?"
    ${Case} 2052 ; Chinese (Simplified)
      StrCpy $HaulnavMessage "Cab Deck 需要 Microsoft Edge WebView2 Runtime，但它在这台电脑上无法运行（缺失或已损坏）。请从 Microsoft 的页面安装它，然后重新运行 Cab Deck 安装程序。$\n$\n现在打开 Microsoft 的页面吗？"
    ${Case} 1028 ; Chinese (Traditional)
      StrCpy $HaulnavMessage "Cab Deck 需要 Microsoft Edge WebView2 Runtime，但它在這台電腦上無法執行（缺少或已損毀）。請從 Microsoft 的網頁安裝，然後重新執行 Cab Deck 安裝程式。$\n$\n現在開啟 Microsoft 的網頁嗎？"
    ${Case} 1066 ; Vietnamese
      StrCpy $HaulnavMessage "Cab Deck cần Microsoft Edge WebView2 Runtime, nhưng nó không chạy trên máy tính này (bị thiếu hoặc bị hỏng). Hãy cài đặt từ trang của Microsoft, rồi chạy lại trình cài đặt Cab Deck.$\n$\nMở trang của Microsoft ngay bây giờ?"
    ${CaseElse}
      StrCpy $HaulnavMessage "Cab Deck needs Microsoft Edge WebView2 Runtime, and it isn't working on this PC (it's missing or damaged). Install it from Microsoft's page, then run Cab Deck's setup again.$\n$\nOpen Microsoft's page now?"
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
!macro HaulnavCloseRunning exe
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
!macro HaulnavMoveAside file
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

!macro HaulnavFreeProgramFiles
  !insertmacro HaulnavCloseRunning "${MAINBINARYNAME}.exe"
  !insertmacro HaulnavCloseRunning "haulnav-maps.exe"
  !insertmacro HaulnavMoveAside "${MAINBINARYNAME}.exe"
  !insertmacro HaulnavMoveAside "haulnav-maps.exe"
  !insertmacro HaulnavMoveAside "haulnav-probe.exe"
!macroend

; Before anything is installed: Haulnav's windows are WebView2's, so with no WebView2 that can run it can't
; start at all. Setup then says so, offers Microsoft's page, and stops (owner 2026-10-24: "so it does not
; continue to install"). Silent, it stops without asking. Then the program files are freed (above).
!macro NSIS_HOOK_PREINSTALL
  Call HaulnavFindWebView2
  ${If} $HaulnavWebView2 == ""
    Call HaulnavWebView2Message
    MessageBox MB_ICONSTOP|MB_YESNO "$HaulnavMessage" /SD IDNO IDNO +2
    ExecShell "open" "${HAULNAV_WEBVIEW2_PAGE}"
    Abort "WebView2 Runtime: missing or damaged"
  ${EndIf}
  !insertmacro HaulnavFreeProgramFiles
!macroend

; The uninstaller (also the one an update runs first) frees them the same way, before Tauri's own check.
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro HaulnavFreeProgramFiles
!macroend

; Windows Firewall: phones reach Cab Deck's phone server (crates/host/src/firewall.rs) only through a rule for
; home ("Private") networks. This installs per user, so Windows asks once (the ExecShellWait "runas" prompt) for
; the admin step. Said no, or silent: the install still succeeds, and the app's "Allow on home networks" button
; makes the same rule later. Same name and ports as firewall.rs (a test compares them). `show rule` needs no
; admin and its exit code doesn't depend on the language, so an update finds the rule and asks nothing. An update
; (passive, $UpdateMode) never asks, even with the rule missing (the player said no, or removed it): a prompt
; every update would be the installer nagging, and the button is there.
!define HAULNAV_FW_RULE "Cab Deck phone (home network)"
!define HAULNAV_FW_PORTS "8765-8769"

!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="${HAULNAV_FW_RULE}"'
  Pop $0
  Pop $1
  ${If} $0 != 0
  ${AndIfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} $UpdateMode <> 1
    ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall add rule name="${HAULNAV_FW_RULE}" dir=in action=allow protocol=TCP localport=${HAULNAV_FW_PORTS} profile=private remoteip=localsubnet program="$INSTDIR\${MAINBINARYNAME}.exe" enable=yes' SW_HIDE
  ${EndIf}
!macroend

; An update runs the old uninstaller first ($UpdateMode 1): the rule stays, so the new version doesn't ask again.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="${HAULNAV_FW_RULE}"'
    Pop $0
    Pop $1
    ${If} $0 == 0
    ${AndIfNot} ${Silent}
      ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="${HAULNAV_FW_RULE}"' SW_HIDE
    ${EndIf}
  ${EndIf}
!macroend
