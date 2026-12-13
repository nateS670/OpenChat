/* ================================================================
   openchat — i18n (Language) layer
   ------------------------------------------------------------------
   The app's source code and templates remain Turkish (unchanged).
   This file translates what's shown ON SCREEN only:
     - Default language: English (site opens in English by default)
     - User can switch to Turkish from Settings → Language
     - Choice is remembered (localStorage) per device
   How it works: instead of editing every one of the hundreds of
   Turkish strings scattered across app.js, we watch the DOM (which
   app.js constantly re-renders via innerHTML) and swap any known
   Turkish phrase for its English translation, live, using a single
   combined regex built from the dictionary below. Nothing is touched
   if the user has chosen Turkish — the original strings pass through
   untouched in that case.
   ================================================================ */
(function(){
  const LANG_KEY = 'sv_lang';

  // 'en' = default (first run). 'tr' = user opted in via Settings.
  window.SV_LANG = localStorage.getItem(LANG_KEY) || 'en';

  window.setSvLang = function(lang){
    if(lang!=='en' && lang!=='tr') return;
    localStorage.setItem(LANG_KEY, lang);
    location.reload();
  };

  document.documentElement.lang = window.SV_LANG === 'tr' ? 'tr' : 'en';

  // 🌐 Giriş/kayıt ekranındaki TR | EN düğmeleri ([data-sv-lang]) — Ayarlar'daki
  // açılır liste ile aynı setSvLang'i kullanır. Dil değişince sayfa yenilendiği
  // için yazılmış kullanıcı adı (şifre ASLA değil) oturum belleğinde taşınır.
  function bindLangButtons(){
    document.querySelectorAll('[data-sv-lang]').forEach(b=>{
      const l = b.getAttribute('data-sv-lang');
      b.setAttribute('aria-pressed', l === window.SV_LANG ? 'true' : 'false');
      if(b._svBound) return;
      b._svBound = true;
      b.addEventListener('click', ()=>{
        if(l === window.SV_LANG) return;
        try{
          const u = document.getElementById('authUsername');
          if(u && u.value) sessionStorage.setItem('sv_auth_user_keep', u.value);
        }catch(_){}
        setSvLang(l);
      });
    });
    try{
      const keep = sessionStorage.getItem('sv_auth_user_keep');
      if(keep){
        sessionStorage.removeItem('sv_auth_user_keep');
        const u = document.getElementById('authUsername');
        if(u && !u.value) u.value = keep;
      }
    }catch(_){}
  }


  if(window.SV_LANG === 'tr'){
    // Native language — nothing to translate, skip building the
    // (fairly large) regex engine entirely. Still make sure the
    // Settings dropdown reflects the current choice.
    const syncTr = ()=>{
      bindLangButtons();
      const sel=document.getElementById('langSelect');
      if(sel){
        sel.value='tr';
        if(!sel._svBound){ sel._svBound=true; sel.addEventListener('change', ()=>setSvLang(sel.value)); }
      }
    };
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', syncTr);
    else syncTr();
    return;
  }

  // ── TR → EN dictionary ──────────────────────────────────────────
  // Longest phrases are matched first (see build step below) so a
  // full sentence like "Yeni şifre (en az 6 karakter):" wins over a
  // shorter fragment like "Yeni". Keys are case-sensitive, exact
  // Turkish substrings as they appear in the source.
  const DICT = {
    // ── Login (3.8 yeni tasarım) ──────────────────────────────────
    "Mesajların,": "Your messages,",
    "Sesli & görüntülü arama": "Voice & video calls",
    "sadece senin.": "yours alone.",
    "uçtan uca şifreli": "end-to-end encrypted",
    "Ayşe": "Ayse",
    "ℹ️ Eski imza biçimi": "ℹ️ Old signature format",
    "Bu gönderen daha önce tam kapsamlı (v2) imzayla mesaj göndermişti, bu mesajda yok: dosya ve alıntı içeriği imzayla korunmuyor. Gönderen eski bir cihaz kullanıyor olabilir.": "This sender used the full (v2) signature before but this message has none: file and quote content are not protected by the signature. The sender may be using an older device.",
    // ── mikrofon kısayolları / yapıştırma ──
    "Varsayılan": "Default",
    "Mikrofon ayarları": "Microphone settings",
    "Mikrofon ayarları (kısayol, bas-konuş)": "Microphone settings (shortcut, push-to-talk)",
    "Aç / kapat": "On / off",
    "Bas-konuş": "Push-to-talk",
    "Aç/kapat tuşu": "On/off key",
    "Bas-konuş tuşu": "Push-to-talk key",
    "Bırakınca kapanma": "Close after release",
    "Hemen": "Instantly",
    "0,2 sn": "0.2 s",
    "0,5 sn": "0.5 s",
    "1 sn": "1 s",
    "Kısayolda bip sesi": "Beep on shortcut",
    "Gürültü engelleme": "Noise suppression",
    "Kısayollar sekme açık ve odaktayken çalışır. Oyundayken: OpenChat tarayıcı eklentisi (extension klasörü, genel kısayol), Chrome'un arama kontrolleri ya da \"Mini kontrol\" kullanılabilir.": "Shortcuts work while this tab is open and focused. While gaming: the OpenChat browser extension (extension folder, global shortcut), Chrome's call controls or the \"Mini control\".",
    "🪟 Mini kontrol penceresi": "🪟 Mini control window",
    "Bir tuşa bas… (Esc iptal)": "Press a key… (Esc to cancel)",
    "Atanmamış": "Not set",
    "Boşluk": "Space",
    "Bu tuş kullanılamaz": "This key can't be used",
    "Ctrl/Cmd kombinasyonları ile Tab, Enter, Esc, Backspace, Delete kullanılamaz.": "Ctrl/Cmd combinations and Tab, Enter, Esc, Backspace, Delete can't be used.",
    "Tuş çakışması": "Key conflict",
    "Bu tuş diğer işleve atanmış.": "This key is already assigned to the other action.",
    "Panodaki resim gönderilsin mi?": "Send the clipboard image?",
    "Gönderilmedi": "Not sent",
    "Sohbet değişti, resim gönderilmedi.": "The chat changed, the image was not sent.",
    // ── 3.8.2 ──────────────────────────────────────────────────────
    "✨ Yeni: Mesajlarda biçimlendirme — **kalın**, *eğik*, ~~üstü çizili~~, satır içi kod, kod bloğu ve > alıntı": "✨ New: Message formatting — **bold**, *italic*, ~~strikethrough~~, inline code, code blocks and > quotes",
    "📋 Yeni: Ctrl+V ile panodaki resmi yapıştırıp göndermek (önce önizleme ve onay sorulur)": "📋 New: Paste an image from the clipboard with Ctrl+V (you get a preview and confirmation first)",
    "🎤 Yeni: Mute düğmesinin yanındaki ⚙ ile mikrofon kısayolu (varsayılan Alt+M) ve bas-konuş modu; arka planda için tarayıcının arama kontrolleri ve \"Mini kontrol\" penceresi": "🎤 New: A ⚙ next to the mute button for a microphone shortcut (Alt+M by default) and push-to-talk; for the background use the browser's call controls and the \"Mini control\" window",
    "Sürüm 3.8.2'de neler değişti": "What changed in version 3.8.2",
    "Sürüm 3.8.2": "Version 3.8.2",
    "🔒 Güvenlik: Mesaj imzası artık dosya içeriğini, dosya boyutunu ve cevap alıntısını da kapsıyor — yolda değiştirilen bir mesaj doğrulamadan geçmiyor (eski sürümlerle uyumlu)": "🔒 Security: The message signature now also covers the file content, file size and the reply quote — a message altered in transit fails verification (compatible with older versions)",
    "ℹ️ Güvenlik: Daha önce tam kapsamlı imza gönderen biri imzasız bir mesaj atarsa mesajın yanında yumuşak bir \"Eski imza biçimi\" rozeti çıkar": "ℹ️ Security: If someone who sent you full-coverage signatures before sends a message without one, a soft \"Old signature format\" badge appears next to the message",
    "💬 Düzeltme: Cevap alıntısı artık gönderenin yazdığı metinden değil, cihazındaki asıl mesajdan gösteriliyor; bulunamayan alıntılar soluk ve \"doğrulanamadı\" notuyla işaretleniyor": "💬 Fix: A reply quote is now taken from the original message on your device instead of the text the sender wrote; quotes that cannot be found are dimmed and marked \"could not be verified\"",
    "📊 Düzeltme: Anketler oy verdikten sonra artık küçülmüyor": "📊 Fix: Polls no longer shrink after you vote",
    "🔗 Gizlilik: Link önizleme artık üçüncü taraf sitelere hiç istek göndermiyor (YouTube bağlantılarında küçük resim gösterilir)": "🔗 Privacy: Link previews no longer send any request to third party sites (YouTube links show a thumbnail)",
    "🎨 Arayüz: Giriş sayfasının sol paneli aydınlık temada artık beyaz": "🎨 Interface: The left panel of the login page is now white in the light theme",
    "🧱 Altyapı: Uygulama kodu (arama, ağ, depolama, çizim) daha küçük ve test edilebilir parçalara ayrıldı; otomatik testler eklendi — görünür bir değişiklik yok": "🧱 Under the hood: The app code (calls, network, storage, rendering) was split into smaller, testable parts and automated tests were added — no visible change",
    // ── 3.8.1 (Yenilikler + yeni ekran metinleri) ──────────────────
    "Sürüm 3.8.1'de neler değişti": "What changed in version 3.8.1",
    "Sürüm 3.8.1": "Version 3.8.1",
    "Giriş →": "Log in →",
    "📞 Düzeltme: Bir arkadaşınla İLK kez arama yaparken aramanın bağlanmaması giderildi (arama kabul edilmeden önce gelen bağlantı adayları artık kaybolmuyor, kimlik doğrulaması bekleniyor)": "📞 Fix: Calls that failed to connect the FIRST time you called a friend are fixed (connection candidates arriving before you accept are no longer lost, and identity verification is now awaited)",
    "📷 Düzeltme: Görüntülü aramada kamera görüntüsü karşıya gitmiyordu / eksik geliyordu — artık iki yönde de gidiyor ve profil kutusunda tam kadraj görünüyor": "📷 Fix: In video calls your camera wasn't reaching the other side / arrived cropped — it now flows both ways and shows the full frame",
    "🖥️ Düzeltme: Ekran paylaşımı artık kişinin profil kutusunda değil, ayrı büyük bir ekranda açılıyor ve tam ekrana alınabiliyor (profil kutusu yalnızca kamera için)": "🖥️ Fix: Screen sharing now opens in its own large stage instead of the person's profile box, and can go full screen (the profile box is for the camera only)",
    "🎬 Düzeltme: GIF'ler sayfa yenilenince veya bazen \"GIF\" yazısı olarak görünüyordu — artık kalıcı ve yüklenemezse bağlantıya dönüşüyor; Giphy sayfa bağlantıları otomatik çevriliyor": "🎬 Fix: GIFs sometimes showed up as the text \"GIF\" (especially after a refresh) — they are now persistent, fall back to a link if they can't load, and Giphy page links are converted automatically",
    "📝 Düzeltme: Eksik olan chat-summary.js eklendi (404 / MIME hatası giderildi), Sohbet Özeti çalışıyor": "📝 Fix: The missing chat-summary.js was added (404 / MIME error resolved), Chat Summary works",
    "🌐 İngilizce giriş ekranında \"Ayşe\" → \"Ayse\"": "🌐 \"Ayşe\" → \"Ayse\" on the English login screen",
    "👥 Düzeltme: Birden fazla kişi aynı anda arayıp katılınca oluşan bozulmalar giderildi (karşılıklı teklif çakışması, ikinci arayana meşgul yanıtı, grup aramasındayken gelen özel aramanın mikrofonu kapatması, sonradan katılanların birbirini duymaması)": "👥 Fix: Problems when several people call and join at the same time are fixed (simultaneous offer clashes, busy reply for a second caller, a private call during a group call cutting your microphone, late joiners not hearing each other)",
    "💬 Düzeltme: Arama bitince sohbette art arda \"arama sonlandı\" mesajlarının spamlanması giderildi; bitmiş aramanın hayalet \"aktif arama\" göstergesi kalmıyor": "💬 Fix: Repeated \"call ended\" messages spamming the chat after a call are gone; a finished call no longer leaves a ghost \"active call\" indicator",
    "📊 Düzeltme: Anket oyları karşıdaki kişiye hiç ulaşmıyordu — artık oylar herkeste sayılıyor, oyunu değiştirebilir ya da aynı seçeneğe tekrar basıp geri alabilirsin": "📊 Fix: Poll votes never reached the other person — votes are now counted for everyone, and you can change your vote or tap the same option again to withdraw it",
    "➕ Düzeltme: Gruplar bölümündeki \"+ Yeni\" butonu grup oluşturma penceresini açmıyordu": "➕ Fix: The \"+ New\" button in the Groups section didn't open the create-group window",
    "🎥 Görüntülü aramada kameralar ekranı bölüşüyor: 2 kişide yan yana, 3 kişide üstte 2 + altta 1, 4 kişide 2×2": "🎥 Cameras now split the screen in video calls: side by side for 2 people, 2 on top + 1 below for 3, a 2×2 grid for 4",
    "🔔 Aramaya biri katılınca ve aramadan çıkınca farklı birer ses çalıyor": "🔔 A different sound now plays when someone joins a call and when someone leaves it",
    "🎨 Düzeltme: Sohbet listesinde (kişi ve gruplarda) satırların sağında beliren kırmızı şerit kaldırıldı": "🎨 Fix: The red strip that appeared on the right of chat rows (people and groups) in the sidebar is gone",
    "🌐 İngilizce: giriş ekranındaki kayıtlı hesapta \"Giriş →\" ve Yenilikler penceresi artık tamamen İngilizce": "🌐 English: \"Giriş →\" on the saved account at login and the What's New window are now fully in English",
    "Toplantı 15:00'te, hazır mısın?": "Meeting at 3 PM, are you ready?",
    "Hazırım ✅ linki gönderiyorum": "I'm ready ✅ sending the link",
    // ── Terms modal ───────────────────────────────────────────────
    "📋 Kullanım Şartları ve Sistem Bilgilendirmesi": "📋 Terms of Use & System Notice",
    "Devam etmeden önce lütfen okuyun.": "Please read before continuing.",
    "Yukarıdaki teknik çalışma prensiplerini, platformun kısıtlamalarını ve sorumluluk reddini okudum, anladım ve kabul ediyorum.": "I have read, understood and accept the technical principles above, the platform's limitations and the disclaimer.",
    "Kayıt Ol / Devam Et": "Sign Up / Continue",
    // ── Ana menü karşılama panosu (3.8) ───────────────────────────
    "Uçtan uca şifreli · Doğrudan P2P": "End-to-end encrypted · Direct P2P",
    "Mesajlaşmak için soldan bir sohbet seç ya da aşağıdan başla.": "Pick a chat on the left or get started below.",
    "Arkadaş ekle": "Add a friend",
    "Totem koduyla yeni bir kişi bul": "Find someone new with their Totem code",
    "Grup oluştur": "Create a group",
    "Birden fazla kişiyle birlikte konuş": "Talk with several people at once",
    "Mesajlarda ara": "Search messages",
    "Tüm sohbetlerde kelime bul": "Find a word across all chats",
    "Sürüm 3.8'de neler değişti": "What changed in version 3.8",
    "Tema, dil ve sohbet özeti": "Theme, language and chat summary",
    "Tema": "Theme",
    "Açık / koyu görünüm arasında geç": "Switch between light and dark",
    "Sunucuda mesaj saklanmaz": "No messages stored on servers",
    "Doğrudan P2P bağlantı": "Direct P2P connection",
    "Sekme kapanınca silinir": "Wiped when the tab closes",
    // ── Sohbet Özeti ──────────────────────────────────────────────
    "Sohbet Özeti": "Chat Summary",
    "Açınca sohbet başlığında 📝 butonu çıkar: mesaj sayısı, öne çıkan satırlar, linkler ve cevap bekleyen sorular. Basit kural tabanlıdır, tamamen cihazında çalışır.": "When on, a 📝 button appears in the chat header: message count, highlighted lines, links and unanswered questions. Simple rule-based, runs entirely on your device.",
    "Cihazında hesaplanır · mesajların hiçbir yere gitmez": "Computed on your device · your messages never leave it",
    "↻ Yenile": "↻ Refresh",
    "Kopyala": "Copy",
    // ── Auth / Login ──────────────────────────────────────────────
    "Hoş Geldin": "Welcome",
    "Hesabınla giriş yap veya yeni hesap oluştur": "Sign in to your account or create a new one",
    "Güvenli, hızlı ve şifreli mesajlaşma platformu.": "A secure, fast, and encrypted messaging platform.",
    "Kullanıcı Adı": "Username",
    "Kullanıcı adını girin...": "Enter your username...",
    "en az 3 karakter, harf/rakam/_": "at least 3 characters, letters/numbers/_",
    "Şifre": "Password",
    "Şifreyi göster/gizle": "Show/hide password",
    "en az 6 karakter": "at least 6 characters",
    "Şifren cihazında saklanır, ağa gitmez": "Your password is stored on your device, never sent over the network",
    "Giriş Yap": "Log In",
    "veya": "or",
    "Şifre Belirle ve Giriş Yap": "Set Password and Log In",
    "🔒 İlk şifreni belirle": "🔒 Set your first password",
    "Yeni şifre (en az 6 karakter):": "New password (at least 6 characters):",
    "Yeni şifreyi tekrar girin:": "Re-enter the new password:",
    "Kullanıcı adı: 3-16 karakter, harf/rakam/_ kullanın.": "Username: 3-16 characters, use letters/numbers/_.",
    "Kullanıcı adı değiştirilemez — bu senin kalıcı kimliğin.": "Username can't be changed — it's your permanent identity.",
    "Lütfen şifrenizi girin.": "Please enter your password.",
    "Şifrenizi girin.": "Enter your password.",
    "Geçersiz şifre": "Invalid password",
    "Şifreler eşleşmiyor!": "Passwords don't match!",
    "Şifre en az 6 karakter olmalı.": "Password must be at least 6 characters.",
    "İsim 3-16 karakter olmalı": "Name must be 3-16 characters",
    "Bu isim şu an başka biri tarafından kullanılıyor!": "This name is currently taken by someone else!",
    "Doğrulanıyor...": "Verifying...",
    "Hazırlanıyor...": "Preparing...",
    "Şifre oluşturuluyor...": "Setting up password...",
    "Hesabınız yedekten kurtarıldı — şifre belirleyin.": "Your account was restored from backup — set a password.",
    "Hesabınız yedekten kurtarıldı.": "Your account was restored from backup.",
    "Hesap Geri Yüklendi": "Account Restored",
    "Şifre Değiştirildi": "Password Changed",
    "✅ Yeni şifreniz kaydedildi.": "✅ Your new password has been saved.",
    "❌ Mevcut şifre yanlış!": "❌ Current password is incorrect!",
    "Mevcut şifreniz:": "Your current password:",
    "🔒 Şifre Değiştir": "🔒 Change Password",
    "Geçersiz.": "Invalid.",

    // ── Sidebar / Chat list ──────────────────────────────────────
    "Sohbetler": "Chats",
    "🔍  Tüm sohbetlerde ara...": "🔍  Search all chats...",
    "Arkadaşlar": "Friends",
    "Arkadaşlar:": "Friends:",
    "Gruplar": "Groups",
    "+ Yeni": "+ New",
    "Henüz grup yok.": "No groups yet.",
    "Henüz kimse yok.": "No one here yet.",
    "İstekler sekmesinden arkadaş ekle!": "Add friends from the Requests tab!",
    "İstekler": "Requests",
    "Gelen İstekler": "Incoming Requests",
    "Yeni İstek": "New Request",
    "İstek gönderildi.": "Request sent.",
    "Arkadaş Ekle": "Add Friend",
    "İsim veya Totem kodu...": "Name or Totem code...",
    "En az 1 arkadaş seç.": "Select at least 1 friend.",
    "Önce arkadaş ekleyin.": "Add a friend first.",
    "Önce bir sohbet seçin.": "Select a chat first.",
    "Mesajlaşmak için soldan bir sohbet seçin.": "Select a chat on the left to start messaging.",
    "Sohbeti aç": "Open chat",
    "Arkadaşlıktan çıkar": "Remove friend",
    "🗑️ Arkadaşlıktan Çıkar": "🗑️ Remove Friend",
    "Arkadaşlık Bitti": "Friendship Ended",
    "Arkadaşların kısa süre içinde görecek.": "Your friends will see this shortly.",
    "Engellenmiş Kullanıcılar": "Blocked Users",
    "Engellenmiş kullanıcı yok.": "No blocked users.",
    "Engel Kaldırıldı": "Unblocked",
    "Çıkarıldı": "Removed",
    "Menü": "Menu",
    "Ara": "Search",
    "Mesajlarda Ara": "Search Messages",
    "Mesajlarda ara...": "Search messages...",
    "Aramak istediğiniz kelimeyi yazın...": "Type the word you want to search for...",
    "🟢 Şu an çevrimiçi": "🟢 Currently online",
    "(hiç bağlantı yok)": "(no connections)",
    "Az önce": "Just now",
    "dk önce": "min ago",
    "Çevrimiçi": "Online",
    "Çevrimdışı": "Offline",
    "Uzakta": "Away",
    "Meşgul": "Busy",
    "Müsait": "Available",
    "Rahatsız Etme": "Do Not Disturb",
    "🔴 Meşgul": "🔴 Busy",
    "🟢 Müsait": "🟢 Available",
    "🟣 Rahatsız Etme": "🟣 Do Not Disturb",
    "Durum": "Status",
    "Özel Durum": "Custom Status",
    "Özel durum yok — yukarıdan ekle": "No custom status — add one above",
    "✅ Durum güncellendi!": "✅ Status updated!",
    "0 üye": "0 members",
    "Üyeler": "Members",
    "· Yönetici": "· Admin",
    "Yöneticiler:": "Admins:",
    "Yöneticisin": "You're an admin",
    "Yönetici Oldun!": "You're now an admin!",
    "Yönetici Yapıldı": "Made Admin",
    "Yöneticilik Devredildi": "Admin Rights Transferred",
    "Artık bu grubun yöneticisisin.": "You're now this group's admin.",
    "Üye Eklendi": "Member Added",
    "Üye Çıkarıldı": "Member Removed",
    "Yönetici Ayarları": "Admin Settings",
    "Grup detayı / ayrıl": "Group details / leave",
    "🚪 Gruptan Çık": "🚪 Leave Group",
    "Gruptan Ayrıldın": "You Left the Group",
    "Gruptan Çıkarıldın": "You Were Removed from the Group",
    "Gruptan çıkarıldınız — arama sonlandı.": "You were removed from the group — call ended.",
    "Yeni Grup Oluştur": "Create New Group",
    "Grubu Kur": "Create Group",
    "Grup Adı": "Group Name",
    "Yeni grup adı": "New group name",
    "Grup adı boş olamaz.": "Group name can't be empty.",
    "Grup Adı Güncellendi": "Group Name Updated",
    "🖼️ Grup Fotoğrafı Değiştir": "🖼️ Change Group Photo",
    "Grup Fotoğrafı Güncellendi": "Group Photo Updated",
    "Fotoğraf değiştir (sadece yönetici)": "Change photo (admin only)",
    "Hesabı Kaldır": "Remove Account",
    "🗑️ Hesabı Kalıcı Sil": "🗑️ Permanently Delete Account",
    "🚪 Çıkış Yap": "🚪 Log Out",

    // ── Profile / Settings ────────────────────────────────────────
    "Profil": "Profile",
    "🖼️ Profil Fotoğrafını Değiştir": "🖼️ Change Profile Photo",
    "Fotoğraf değiştir": "Change photo",
    "Fotoğraf Güncellendi": "Photo Updated",
    "Kimlik Güncellendi": "Identity Updated",
    "Totem: ...": "Totem: ...",
    "🔑 Totem Kodun": "🔑 Your Totem Code",
    "Kopyalandı": "Copied",
    "Ayarlar": "Settings",
    "⚙️ Ayarlar": "⚙️ Settings",
    "Görünüm": "Appearance",
    "Koyu": "Dark",
    "🌙 Koyu Mod": "🌙 Dark Mode",
    "Tema değiştir": "Change theme",
    "Hesap": "Account",
    "Bağlantı": "Connection",
    "İstatistikler": "Statistics",
    "📊 Mesaj İstatistikleri": "📊 Message Statistics",
    "📊 Mesaj İstatistiklerim": "📊 My Message Statistics",
    "En çok konuştuğun kişiler": "People you talk to most",
    "Günlük aktivite dağılımı": "Daily activity breakdown",
    "📤 Gönderilen": "📤 Sent",
    "📥 Alınan": "📥 Received",
    "🎙️ Ses mesajı": "🎙️ Voice message",
    "💬 Mesaj Gönder": "💬 Send Message",
    "Henüz kimse görmedi": "No one has seen this yet",
    "🎆 Mesaj Efektleri": "🎆 Message Effects",
    "Beta 3.5": "Beta 3.5",
    "WebRTC P2P Bağlantıları": "WebRTC P2P Connections",
    "Mesajlar P2P — broker görmez (WebRTC DC)": "Messages are P2P — the broker never sees them (WebRTC DC)",
    "İzin Reddedildi": "Permission Denied",
    "İzinler Verildi": "Permissions Granted",
    "Yetki Alındı": "Permission Granted",

    // ── Chat area / composer ─────────────────────────────────────
    "Mesajınızı yazın...": "Type your message...",
    "Gönder": "Send",
    "Gönder ✈": "Send ✈",
    "Cevapla": "Reply",
    "Yanıtla": "Reply",
    "↩ Yanıtlanıyor:": "↩ Replying to:",
    "Mesajı düzenle:": "Edit message:",
    "Düzenle": "Edit",
    "Bu mesajı herkesten silmek istiyor musun?": "Do you want to delete this message for everyone?",
    "Bu mesaj silindi": "This message was deleted",
    "Mesaj Gönderilemedi": "Message Could Not Be Sent",
    "Emoji": "Emoji",
    "Yüzler": "Faces",
    "GIF": "GIF",
    "GIF Gönder": "Send GIF",
    "🎬 GIF Gönder": "🎬 Send GIF",
    "GIF URL'si yapıştır (tenor.com, giphy.com...)": "Paste a GIF URL (tenor.com, giphy.com...)",
    "Yalnızca Tenor, Giphy veya Imgur bağlantılarına izin veriliyor.": "Only Tenor, Giphy, or Imgur links are allowed.",
    "Galeri": "Gallery",
    "Dosya/Resim Gönder": "Send File/Image",
    "Dosyayı buraya bırak": "Drop the file here",
    "Max 10MB · Resim, video, PDF, müzik...": "Max 10MB · Image, video, PDF, music...",
    "Dosya Çok Büyük": "File Too Large",
    "Belge": "Document",
    "Müzik": "Music",
    "Sesli mesaj (basılı tut)": "Voice message (press and hold)",
    "Anket": "Poll",
    "📊 Anket Oluştur": "📊 Create Poll",
    "Soru...": "Question...",
    "Seçenek 1": "Option 1",
    "Seçenek 2": "Option 2",
    "+ Seçenek Ekle": "+ Add Option",
    "Anketi Gönder 📊": "Send Poll 📊",
    "Kaybolucak Mesaj": "Disappearing Message",
    "Süreli": "Timed",
    "Süreli Mesaj": "Timed Message",
    "⏱️ Kaybolucak mesaj modu açık": "⏱️ Disappearing message mode is on",
    "10 sn": "10 sec",
    "30 sn": "30 sec",
    "1 dk": "1 min",
    "5 dk": "5 min",
    "1 saat": "1 hour",
    "Özel Mesaj": "Private Message",
    "🔒 Mesaj geçmişinizi görmek için şifrenizi tekrar girin.": "🔒 Re-enter your password to view your message history.",
    "🔒 Güvenlik kodu (göster)": "🔒 Security code (show)",
    "Alıntılanan mesaj bu cihazda bulunamadı; içerik doğrulanamadı.": "The quoted message was not found on this device; its content could not be verified.",

    // ── Calls / screen share ─────────────────────────────────────
    "Görüntülü": "Video",
    "Görüntülü Ara": "Video Call",
    "Sesli Ara": "Voice Call",
    "Sesli arama geliyor...": "Incoming voice call...",
    "Çağrılıyor": "Calling",
    "Aramayı Kapat": "Close Call",
    "Aramayı İptal Et": "Cancel Call",
    "Reddet": "Decline",
    "Kabul Et": "Accept",
    "Kamera Aç/Kapat": "Toggle Camera",
    "Kamera Aç": "Turn On Camera",
    "Kamerayı Kapat": "Turn Off Camera",
    "Kamera Hatası": "Camera Error",
    "Kamera açılamadı, yalnızca sesli devam ediliyor.": "Couldn't open camera, continuing audio-only.",
    "Kamera izni alınamadı veya cihaz bulunamadı.": "Couldn't get camera permission or no device found.",
    "Kamera kapatıldı.": "Camera turned off.",
    "📷 Kamera kapatıldı (arama bitti)": "📷 Camera turned off (call ended)",
    "Mikrofon": "Microphone",
    "Mikrofon başka bir uygulama tarafından kullanılıyor.": "Microphone is being used by another app.",
    "Mikrofon bulunamadı.": "Microphone not found.",
    "Mikrofon bulunamadı. Cihazı bağlı olduğundan emin ol.": "Microphone not found. Make sure the device is connected.",
    "Mikrofon erişimi reddedildi. Tarayıcı ayarlarından izin ver.": "Microphone access denied. Allow it from your browser settings.",
    "Mikrofon izni alınamadı, yalnızca görüntü gönderilecek.": "Couldn't get microphone permission, video-only will be sent.",
    "Mikrofon izni alınamadı.": "Couldn't get microphone permission.",
    "🎤 Mikrofon izni olmadan arama yapılamaz.": "🎤 Can't make a call without microphone permission.",
    "🎤 Mikrofon kapatıldı (arama bitti)": "🎤 Microphone turned off (call ended)",
    "Bu tarayıcı/bağlantı mikrofonu desteklemiyor (HTTPS gerekli olabilir).": "This browser/connection doesn't support the microphone (HTTPS may be required).",
    "Aramalar için tarayıcı ayarlarından izin verebilirsin.": "You can grant permission for calls from your browser settings.",
    "✅ Mikrofon ve kamera hazır. Artık arayabilirsin.": "✅ Microphone and camera are ready. You can call now.",
    "Ses": "Audio",
    "Hoparlör": "Speaker",
    "Hoparlör ": "Speaker ",
    "🔊 Varsayılan Hoparlör": "🔊 Default Speaker",
    "Cihaz listesi alınamadı:": "Couldn't get device list:",
    "Ekran Paylaş": "Share Screen",
    "Paylaşımı Durdur": "Stop Sharing",
    "🔐 PBKDF2-SHA256 · Şifren ağa gitmez · Mesajlar P2P şifreli (WebRTC)": "🔐 PBKDF2-SHA256 · Your password never leaves your device · Messages are P2P encrypted (WebRTC)",
    "⏹ Paylaşımı Durdur": "⏹ Stop Sharing",
    "Ekran Paylaşımı": "Screen Sharing",
    "Ekran Paylaşılıyor": "Screen Being Shared",
    "Ekran paylaşımı başlatılamadı:": "Couldn't start screen sharing:",
    "Ekran track hatası:": "Screen track error:",

    // ── Message stats panel ───────────────────────────────────────
    "🌙 Gece": "🌙 Night",
    "🌅 Sabah": "🌅 Morning",
    "☀️ Öğle": "☀️ Afternoon",
    "🌆 Akşam": "🌆 Evening",
    "📎 Dosya": "📎 File",
    "En aktif saat: ": "Most active hour: ",
    "Bu saatte ": "At this hour, ",
    " mesaj — toplam ": " messages — total ",
    " mesaj": " messages",
    "Henüz mesaj yok.": "No messages yet.",

    // ── System / activity messages (name prefix + this suffix) ────
    " aramadan ayrıldı.": " left the call.",
    " aramayı reddetti.": " declined the call.",
    " arkadaşlık isteğini kabul etti.": " accepted the friend request.",
    " artık arkadaşın değil.": " is no longer your friend.",
    " artık engelli değil.": " is no longer blocked.",
    " artık yönetici değil.": " is no longer an admin.",
    " artık yönetici.": " is now an admin.",
    " bağlantısı kesildi.": " connection lost.",
    " ekranını paylaşıyor.": " is sharing their screen.",
    " engellenmiş.": " blocked.",
    " grup adını \"": " changed the group name to \"",
    " gruptan çıkarıldı.": " was removed from the group.",
    " ile bağlantı kesildi.": " disconnected.",
    " ile ilk kez konuşuyorsunuz. Güvenlik kodunu mümkünse başka bir kanaldan doğrulayın.": " — this is your first conversation. Verify the security code through another channel if possible.",
    " izni daha önce reddedildi — tarayıcı ayarlarından açman gerekebilir.": " permission was previously denied — you may need to enable it in your browser settings.",
    " için anahtar değişti.": " — security key changed.",
    " kişisini engellemek istiyor musun?": " — do you want to block this person?",
    " kişisini gruptan çıkarmak istiyor musun?": " — do you want to remove this person from the group?",
    " kişisini çıkarmak istiyor musun?": " — do you want to remove this person?",
    " kişi aktif": " people active",
    " kişi)": " people)",
    " kişi": " people",
    " listeden çıkarıldı.": " removed from the list.",
    " sizi listeden çıkardı.": " removed you from the list.",
    " sonuç": " results",
    " tarafından kapatıldı.": " — closed it.",
    " yeni yönetici oldu.": " is the new admin.",
    " zaten paylaşıyor.": " is already sharing.",
    " · Süre: ": " · Duration: ",
    " üye · ": " members · ",
    " Üye": " Member",
    " üye": " member",
    " şu anda başka bir aramada.": " is currently in another call.",
    "Çıkar": "Remove",
    " grubundan ayrıldınız.": " — you left the group.",
    " grubundan ayrılmak istiyor musun?": " — do you want to leave this group?",
    " grubundan çıkardı.": " — removed you from the group.",
    " hesabı kaldırıldı": " — account removed",
    " için sonuç bulunamadı.": ": no results found.",
    " olarak değiştirdi.": " (updated).",
    "% (Sağ tık: ayarla)": "% (Right-click to set)",
    "Video kalitesi ayarlandı: ": "Video quality set to: ",
    "ms Kayıp:": "ms Loss:",
    "Çağrı ": "Call ",
    "👥 Grup Araması · ": "👥 Group Call · ",
    "📞 Aramaya Katıl (": "📞 Join Call (",
    "📞 Grup araması sona erdi": "📞 Group call ended",
    "📵 Cevapsız arama · ": "📵 Missed call · ",
    "🔒 Çok fazla yanlış deneme! ": "🔒 Too many incorrect attempts! ",
    "Hiç grup yok.": "No groups at all.",
    " (düzenlendi)": " (edited)",
    "🔊 Aktif Arama — Katıl": "🔊 Active Call — Join",
    "Yüklenemedi": "Failed to load",
    "Seçenek ": "Option ",

    "Görüntülü arama başladı 📷": "Video call started 📷",
    "Çağrıyı sonlandırdınız.": "You ended the call.",
    "Arama arka planda sürdürülüyor. Geri dönmek için tekrar arayın.": "The call is continuing in the background. Call again to return.",
    "Arama zaten başlatılıyor, atlanıyor.": "Call is already starting, skipping.",
    "🔙 Aramaya Dön": "🔙 Return to Call",
    "📞 Aktif Arama": "📞 Active Call",
    "📞 Aktif Grup Araması": "📞 Active Group Call",
    "📞 Aramaya Katıl": "📞 Join Call",
    "Küçült": "Minimize",
    "Büyüt": "Maximize",
    "⛶ Tam Ekran": "⛶ Full Screen",
    "Çift tıkla: Tam Ekran": "Double-click: Full Screen",
    "Cevapsız Arama": "Missed Call",
    "· Süre:": "· Duration:",
    "Süre:": "Duration:",
    "kapatıldı": "closed",
    "sonlandırdınız": "ended",
    "kullanıcı": "user",
    "Yayın kalitesi": "Stream quality",
    "📶 Yayın Kalitesi": "📶 Stream Quality",
    "📶 Ağ Kalitesi": "📶 Network Quality",
    "Otomatik moda geçildi": "Switched to Auto mode",
    "İzleniyor...": "Watching...",

    // ── Connection / network status & errors ─────────────────────
    "● Bağlanıyor...": "● Connecting...",
    "Bağlanıyor...": "Connecting...",
    "Ağa bağlanılıyor...": "Connecting to network...",
    "● Ağa Bağlı": "● Connected to Network",
    "● Bağlantı Kesildi": "● Disconnected",
    "Bağlantı Hatası": "Connection Error",
    "Bağlantı kurulamadı.": "Couldn't establish connection.",
    "⚠️ Bağlantı Hatası": "⚠️ Connection Error",
    "⚠️ Bağlantı kesildi": "⚠️ Connection lost",
    "⚠️ Güvenlik Uyarısı": "⚠️ Security Warning",
    "⚠️ ICE başarısız": "⚠️ ICE failed",
    "⚠️ Yapılandırma Hatası": "⚠️ Configuration Error",
    "✅ Bağlantı kuruldu:": "✅ Connection established:",
    "❌ Bağlantı başarısız (ICE restart sonrası).": "❌ Connection failed (after ICE restart).",
    "❌ Bağlantı kurulamadı.": "❌ Couldn't establish connection.",
    "❌ Bağlantı yeniden kurulamadı (zaman aşımı).": "❌ Couldn't reconnect (timed out).",
    "❌ ICE başarısız:": "❌ ICE failed:",
    "❌ ICE restart başarısız.": "❌ ICE restart failed.",
    "ICE başarısız — yeniden bağlanılıyor...": "ICE failed — reconnecting...",
    "ICE hazırlanıyor...": "Preparing ICE...",
    "ICE yeniden bağlanıyor...": "ICE reconnecting...",
    "Sınırlı bağlantı (TURN yok — sunucu hatası)": "Limited connection (no TURN — server error)",
    "Uzak bağlantı çalışmayabilir.": "The remote connection may not work.",
    "Sunucu ayarları alınamadı, tekrar denenecek.": "Couldn't fetch server settings, will retry.",
    "MQTT kütüphanesi yüklenemedi. Sayfa yenileyin.": "Couldn't load the MQTT library. Please refresh the page.",
    "getDB parse hatası, backup deneniyor:": "getDB parse error, trying backup:",
    "Backup\\'tan kurtarıldı:": "Restored from backup:",
    "Oturum restore hatası:": "Session restore error:",
    "🔐 Yeni Güvenli Bağlantı": "🔐 New Secure Connection",
    "için yeni anahtar kabul edildi.": "a new key was accepted for.",
    "için yeni güvenlik anahtarı kabul edildi.": "a new security key was accepted for.",
    "için pinlenen kimlik anahtarıyla eşleşmiyor.": "doesn't match the pinned identity key for.",
    "\" için kimlik doğrulanamadı, bağlantı kurulmadı.": "\" could not be verified, connection not established.",
    "\" için kimlik doğrulanamadı, bağlantı reddedildi.": "\" could not be verified, connection rejected.",
    "— atlandı": "— skipped",


    // ── Changelog / What's New modal ─────────────────────────────
    "Yenilikler": "What's New",
    "Sürüm 3.8": "Version 3.8",
    "🎨 Yeni: Giriş ekranı baştan tasarlandı — masaüstünde canlı sohbet önizlemeli yeni karşılama sahnesi, cam efektli özellik kartları, yenilenen form ve buton": "🎨 New: The login screen was redesigned from scratch — on desktop a new welcome stage with a live chat preview, glass-effect feature cards, and a refreshed form and button",
    "🌐 Giriş/kayıt formuna TR / EN dil seçici geri geldi (kayıt şartları penceresinde de var); seçilen dilde kayıt şartları gösterilir ve forma tema düğmesi eklendi": "🌐 The TR / EN language switch is back on the login/sign-up form (and in the terms window); the terms are shown in the chosen language, and a theme button was added to the form",
    "🖥️ Yeni: Ana menü (masaüstü) yenilendi — koyu yan çubuk, daha büyük başlık ve yuvarlak sohbet kartları, selam veren karşılama panosu ve hızlı eylem kartları": "🖥️ New: The main menu (desktop) was refreshed — dark side rail, larger heading and rounded chat cards, a greeting welcome board and quick-action cards",
    "📝 Yeni: Ayarlar → Sohbet Özeti — açınca sohbet başlığında 📝 butonu çıkar; mesaj sayısı, kim ne kadar yazdı, öne çıkan satırlar, linkler ve cevap bekleyen soruları gösterir ve kopyalanabilir": "📝 New: Settings → Chat Summary — when on, a 📝 button appears in the chat header; it shows message count, who wrote how much, highlighted lines, links and unanswered questions, and can be copied",
    "🔒 Sohbet Özeti basit kurallarla, tamamen cihazında çalışır; kapalıyken hiçbir şey çalışmaz, dışarıdan dosya indirilmez": "🔒 Chat Summary uses simple rules and runs entirely on your device; when off nothing runs, and no files are downloaded from outside",
    "🧹 Deneysel model tabanlı özellikler kaldırıldı; uygulama artık dışarıdan model dosyası indirmiyor (daha hafif, daha güvenli ve daha dar bir CSP)": "🧹 Experimental model-based features were removed; the app no longer downloads model files from outside (lighter, safer and a tighter CSP)",
    "🐛 Masaüstünde yan çubuğun altındaki Ayarlar düğmesinin ekran dışında kalması düzeltildi": "🐛 Fixed the Settings button at the bottom of the desktop side rail being cut off-screen",
    "Sürüm 3.7": "Version 3.7",
    "Sürüm 3.6": "Version 3.6",
    "Eski sürüm": "Old version",
    "Hızlı ama daha çok bellek kullanır. Kapalıyken WASM (daha yavaş, daha az RAM) ile çalışır.": "Faster but uses more memory. When off, it runs on WASM (slower, less RAM).",
    "Sunucu ayarları alınamadı. Otomatik olarak yeniden denenecek.": "Server settings could not be loaded. Retrying automatically.",
    "🔔 Bağlantı/yapılandırma hatalarında toast spam'i giderildi: tek bildirim + üstel geri çekilme (4s→60s), internet dönünce otomatik yeniden bağlanma": "🔔 Fixed notification spam on connection/config errors: one notification + exponential backoff (4s→60s), auto-reconnect when the network returns",
    "✨ Giriş/kayıt sonrası karşılama animasyonu — ekran yumuşakça oturur, avatarın ortada büyüyerek kısa bir \"Hoş geldin\" gösterir (hareket azaltma ayarına saygılı)": "✨ Welcome animation after sign-in/sign-up — the screen settles in smoothly and your avatar pops up with a short \"Welcome\" (respects reduced-motion)",
    "🔒 Kapsamlı güvenlik sıkılaştırması: mesaj bazlı imzalama, DataChannel/e2e kimlik sahteciliği koruması, grup yönetici yetki kontrolleri": "🔒 Extensive security hardening: per-message signing, DataChannel/e2e identity spoofing protection, group admin permission checks",
    "🛡️ CSP (Content Security Policy) sıkılaştırıldı; eksik güvenlik başlıkları ve SRI eklendi": "🛡️ Tightened the Content Security Policy; added missing security headers and SRI",
    "📋 Yeni: Kayıt/giriş sırasında kullanım şartları ve sistem bilgilendirme onayı": "📋 New: Terms of use and system notice acceptance during sign-up/sign-in",
    "🖥️ Nav rail: gruplar arası boşluk ve ince ayırıcılar eklendi, ayarlar ikonu hizalaması düzeltildi": "🖥️ Nav rail: added spacing and thin dividers between groups, fixed settings icon alignment",
    "📶 Bağlantı göstergesine üzerine gelince detaylı P2P/sinyal durumu gösteren tooltip eklendi": "📶 Added a tooltip on the connection indicator showing detailed P2P/signal status",
    "📞 Grup aramalarında bazı katılımcılara yeni gelen kişinin görünmemesi/duyulmaması sorunu giderildi": "📞 Fixed new joiners sometimes not being seen/heard by some participants in group calls",

    // ── Misc labels seen in HTML frame ────────────────────────────
    "İptal": "Cancel",
    "Ekle": "Add",
    "Kaydet": "Save",
    "Kapat": "Close",
    "Geri": "Back",
    "Sil 🗑️": "Delete 🗑️",
    "openchat": "openchat",
  };

  // Build a single regex from all keys, longest-first so full
  // phrases win over their own shorter substrings. Each key also
  // gets a Turkish-aware word-boundary check (JS's built-in \b
  // doesn't understand ç/ğ/ı/ö/ş/ü) so a short key like "Ara" can
  // never eat part of an unrelated word like "Arama".
  const TR_WORD = "A-Za-zÇçĞğİıÖöŞşÜü0-9_";
  const isWordChar = ch => new RegExp('['+TR_WORD+']').test(ch);
  const keys = Object.keys(DICT).sort((a,b)=>b.length-a.length);
  const parts = keys.map(k=>{
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const pre = isWordChar(k[0]) ? '(?<!['+TR_WORD+'])' : '';
    const post = isWordChar(k[k.length-1]) ? '(?!['+TR_WORD+'])' : '';
    return pre+esc+post;
  });
  const RE = new RegExp(parts.join('|'), 'g');

  function translateStr(s){
    if(!s) return s;
    return s.replace(RE, m => DICT[m] !== undefined ? DICT[m] : m);
  }
  window._t = translateStr; // exposed in case app.js-side code wants it later

  const ATTRS = ['title','placeholder','aria-label'];

  function translateEl(el){
    if(el.nodeType!==1) return;
    for(const a of ATTRS){
      if(el.hasAttribute && el.hasAttribute(a)){
        const v = el.getAttribute(a);
        const nv = translateStr(v);
        if(nv!==v) el.setAttribute(a, nv);
      }
    }
  }

  function translateTextNode(node){
    const v = node.nodeValue;
    if(!v || !v.trim()) return;
    const nv = translateStr(v);
    if(nv!==v) node.nodeValue = nv;
  }

  function translateSubtree(root){
    if(root.nodeType===3){ translateTextNode(root); return; }
    if(root.nodeType!==1) return;
    translateEl(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n;
    while((n = walker.nextNode())) translateTextNode(n);
    // also translate attrs on all descendants
    root.querySelectorAll && root.querySelectorAll('[title],[placeholder],[aria-label]').forEach(translateEl);
  }

  function syncLangSelect(){
    bindLangButtons();
    const sel = document.getElementById('langSelect');
    if(sel && !sel._svBound){
      sel._svBound = true;
      sel.addEventListener('change', ()=>setSvLang(sel.value));
    }
    if(sel) sel.value = window.SV_LANG;
  }

  function init(){
    translateSubtree(document.body);
    syncLangSelect();
    const mo = new MutationObserver(muts=>{
      for(const m of muts){
        if(m.type==='childList'){
          m.addedNodes.forEach(translateSubtree);
        } else if(m.type==='characterData'){
          translateTextNode(m.target);
        } else if(m.type==='attributes'){
          translateEl(m.target);
        }
      }
    });
    mo.observe(document.body, {
      childList:true, subtree:true, characterData:true,
      attributes:true, attributeFilter: ATTRS
    });
  }

  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
