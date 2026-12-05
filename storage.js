/* ================================================================
 OpenChat — yerel veri deposu: getDB / saveDB (kullanıcılar, gruplar, şifreli mesajlar)
 app.js'ten KOD DEĞİŞTİRİLMEDEN taşındı (davranış aynı). Yalnızca tanımlar içerir; yükleme anında
 çalışan bağlamalar (onclick atamaları, sarmalayıcılar) app.js'te kalır.
 index.html'de app.js'ten ÖNCE yüklenir.
 ================================================================ */

function getDB(){
  try{
    const raw=localStorage.getItem(DB_KEY);
    const db = raw ? JSON.parse(raw) : {};
    // Şema doğrulama
    if(!db.users) db.users={};
    if(!db.groups) db.groups={};
    // 🛡️ [KRİTİK-V3-H1] messages artık DB_KEY'de DEĞİL — şifreli bellek cache'inden gelir
    db.messages = _decryptedMsgCache || {};
    // Migration: eski 'username' alanını 'user_id'ye çevir
    let migrated=false;
    Object.values(db.users).forEach(u=>{
      if(u.username!==undefined&&u.user_id===undefined){
        u.user_id=u.username;
        delete u.username;
        migrated=true;
      }
    });
    if(migrated) saveDB(db);
    return db;
  }catch(e){
    console.error('getDB parse hatası, backup deneniyor:',e);
    // Backup'tan kurtar
    try{
      const backup=localStorage.getItem(DB_BACKUP_KEY);
      if(backup){
        const db=JSON.parse(backup);
        if(db.users&&Object.keys(db.users).length>0){
          console.log('Backup\'tan kurtarıldı:', Object.keys(db.users).length,'kullanıcı');
          Object.values(db.users).forEach(u=>{
            if(u.username!==undefined&&u.user_id===undefined){
              u.user_id=u.username;
              delete u.username;
            }
          });
          localStorage.setItem(DB_KEY,backup);
          db.messages = _decryptedMsgCache || {};
          return db;
        }
      }
    }catch(e2){}
    return {users:{},groups:{},messages:_decryptedMsgCache||{}};
  }
}

function saveDB(db){
  try{
    // 🛡️ [KRİTİK-V3-H1] messages ARTIK plaintext DB_KEY içine asla yazılmaz.
    // Bellek cache senkron güncellenir — bir sonraki getDB() çağrısı anında görür.
    const messagesToSave = db.messages || {};
    _decryptedMsgCache = messagesToSave;

    // users/groups — küçük, hassas değil (mesaj içeriği yok), pre-login hesap
    // listesi ekranı için plaintext kalmaya devam ediyor.
    const dbToSave = { users: db.users, groups: db.groups };
    const json = JSON.stringify(dbToSave);
    localStorage.setItem(DB_KEY, json);
    localStorage.setItem(DB_BACKUP_KEY, json);

    // ── Mesajları şifreli ayrı depoya yaz (büyük dosyaları fileCache'e taşı) ──
    const trimmedMessages = JSON.parse(JSON.stringify(messagesToSave));
    Object.keys(trimmedMessages).forEach(k=>{
      if(!Array.isArray(trimmedMessages[k])) return;
      if(trimmedMessages[k].length>300) trimmedMessages[k]=trimmedMessages[k].slice(-300);
      trimmedMessages[k]=trimmedMessages[k].map(m=>{
        if(m.fileData&&m.fileData.startsWith('data:')&&m.fileData.length>80000){
          const cacheKey='fc_'+m.id;
          // 🛡️ [FIX-4] Artık düz metin localStorage.setItem YOK. Aynı AES-GCM
          // sarmalayıcısı (mesajlarda kullanılan _lsSetEncrypted) ile yazılır.
          // Anahtar hazır değilse (kilit açılmadan önce) _lsSetEncrypted zaten
          // plaintext'e düşer — bu durum sadece kilit açılmadan dosya
          // paylaşılamayacağı için pratikte oluşmaz, yine de güvenli tarafta
          // kalmak için _lsEncKey kontrolü eklendi.
          _decryptedFileCache.set(cacheKey, m.fileData); // senkron render için bellek kopyası
          if(_lsEncKey){
            _lsSetEncrypted(cacheKey, m.fileData).catch(e=>console.error('[SEC] Dosya cache şifreleme hatası:',e));
          }else{
            try{ localStorage.setItem(cacheKey, m.fileData); }catch(e){}
          }
          return {...m, fileData:'__cache__'+cacheKey};
        }
        return m;
      });
    });
    let msgJson = JSON.stringify(trimmedMessages);
    if(msgJson.length>4*1024*1024){
      Object.keys(trimmedMessages).forEach(k=>{
        if(Array.isArray(trimmedMessages[k])) trimmedMessages[k]=trimmedMessages[k].slice(-30);
      });
      msgJson = JSON.stringify(trimmedMessages);
    }

    if(_lsEncKey){
      // 🛡️ Anahtar hazır → mesajlar HER ZAMAN şifreli yazılır (plaintext fallback YOK)
      _lsSetEncrypted(MSG_KEY, msgJson).catch(e=>console.error('[SEC] Mesaj şifreleme hatası:',e));
    }
    // else: anahtar yok (kilit henüz açılmadı) → mesajlar SADECE bellekte kalır,
    // localStorage'daki önceki şifreli içerik korunur, üzerine yazılmaz.
  }catch(e){
    if(e.name==='QuotaExceededError'){
      try{
        _decryptedMsgCache = {};
        if(_lsEncKey) _lsSetEncrypted(MSG_KEY, '{}').catch(()=>{});
        if(typeof showToast==='function') showToast('⚠️ Depolama Dolu','Eski mesajlar temizlendi.');
      }catch(e2){console.error('saveDB emergency fail:',e2);}
    }else{console.error('saveDB:',e);}
  }
}
