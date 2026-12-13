# OpenChat Mikrofon Kısayolu (Chrome / Edge eklentisi)

Web sayfaları, tarayıcı odakta değilken klavyeyi duyamaz; bu yüzden uygulama içindeki Alt+M oyundayken
çalışmaz. Bu küçük eklenti, tarayıcının **genel (global) kısayol** özelliğini kullanarak OpenChat'teki
mikrofonu oyundayken de açıp kapatır.

## Kurulum
1. Chrome/Edge'de `chrome://extensions` aç, sağ üstten **Geliştirici modu**nu aç.
2. **Paketlenmemiş öğe yükle** ile bu `extension` klasörünü seç.
3. `chrome://extensions/shortcuts` sayfasına git. "OpenChat Mikrofon Kısayolu" altında:
   - **Mikrofonu aç / kapat** için istediğin tuşu ata (örn. `Ctrl+Shift+M`, ya da `Ctrl+Shift+9` hazır gelir),
   - sağdaki **Kapsam** (Scope) menüsünden **Genel (Global)** seç. Bu adım şart: "Chrome'da" kalırsa oyundayken çalışmaz.
   - İstersen ayrı tuşlarla **Mikrofonu aç** ve **Mikrofonu kapat** komutlarını da ata (bas-konuş gibi kullanmak için değil, kesin durum için).
4. OpenChat sekmesini bir kez yenile.

## Notlar
- Tarayıcı açık olmalı ve OpenChat sekmesi bir aramada olmalı (sekme arka planda olabilir).
- Chrome genel kısayollarda yalnızca basma olayını verir, bırakmayı vermez: **bas-konuş bu yolla yapılamaz**, yalnızca aç/kapat.
- Kısayola basınca mikrofon durumu değişir ve (ayarlıysa) kısa bir bip duyarsın.
- Gizlilik: eklenti yalnızca `https://openchatt.vercel.app/*` adresinde çalışır, başka bir izin istemez, hiçbir veri toplamaz veya göndermez.
- Siteyi farklı bir adresten kullanıyorsan `manifest.json` içindeki üç adresi (`host_permissions`, `content_scripts.matches`) ve `background.js` içindeki `OPENCHAT_URLS` değerini değiştir.
- Firefox bu "genel kısayol" özelliğini desteklemez.
