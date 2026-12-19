# Zaman Yolcuları — Eski Çağ Medeniyetleri 3D (9. Sınıf Tarih)

MEB **OGM Materyal 9. Sınıf Tarih Ders Kitabı (s. 66–161, 2. Ünite: Eski Çağ Medeniyetleri)** kapsamında hazırlanan etkileşimli 3D eğitim animasyonu, karakter diyalogları, UV skin stüdyosu ve 3D GLB model paketi.

## Özellikler
- **6 Etkileşimli 3D Bölüm (`TAR.9.2.1` – `TAR.9.2.5`):**
  1. **Zaman Portalı (s. 66–69):** Kabartmalı 3D Akdeniz–Avrasya haritası, 5 medeniyet havzası, zaman çizelgesi kaydırıcısı ve 12 anahtar kavram sözlüğü.
  2. **Tarım Devrimi & İlk Yazı (s. 70–86):** Göbeklitepe T-dikilitaşları, Çatalhöyük evleri, nehir, buğday tarlaları ve Sümer çivi yazılı tablet.
  3. **Yönetenler & Savaşanlar (s. 87–108):** Mezopotamya, Mısır, Hitit (savaş arabaları), Roma (Testudo) ve Asya Hun (canlı **Turan Taktiği**).
  4. **Hukuk Meydanı (s. 109–123):** Hareketli altın Adalet Terazisi, Hammurabi, Hitit, Roma 12 Levha ve Türk Töresi.
  5. **İnanç, Bilim & Sanat (s. 124–143):** Gündüz↔Gece geçişli gökyüzü, 3 katlı Ziggurat rasathanesi, Piramit, Pazırık Halısı.
  6. **Konargöçer Oba (s. 144–154):** Yaylak↔Kışlak mevsim kaydırıcısı, kar yağışı, sökülüp kurulabilen kubbeli keçe otağ (`kerege` kafes, `uvuk` direkleri, `tündük`, 3D ocak ateşi) ve bozkır atı.
- **18 Anatomik Heykelsi 3D İnsan Avatarı:** Stardew Valley tarzı diyalog kutusu, Türkçe seslendirme (`Web Speech API`) + konuşma efektleri, kalp sayacı ve zorunlu bölüm geçiş izin penceresi.
- **UV Skin Stüdyosu:** 18 karakter ve 7 3D anıt/model için canlı 512×512 4-kadranlı UV boyama, sürükle-bırak doku yükleme ve PNG indirme.
- **Ölçme ve Değerlendirme (s. 155–161):** 10 çoktan seçmeli soru + Soru 16–19 açık uçlu örnek cevaplar.
- **Çift 3D Motor Mimarisi:** Donanım hızlandırmalı tarayıcılarda **Three.js r128 WebGL (Tier 1–3)**, WebGL kapalı ortamlarda ise aynı 3D sahneyi Z-tamponlu ve perspektif-doğru doku kaplamalı olarak çizen **saf JS 3D Yazılım Motoru**.

## Dosya Yapısı
- `index.html` — Tüm portreleri ve Nano Banana dokularını gömülü içeren tek dosyalık canlı web uygulaması.
- `tarih9_3d_modeller_script.js` — Bağımsız Three.js r128 anatomik avatar ve 3D anıt üretici modül.
- `tarih9_blender_skin_pipeline.py` — Blender 4.x/5.x uyumlu 3D modelleme & UV hattı betiği.
- `tarih9_glb_olusturucu.py` — 6 adet `.glb` dosyasını üreten Python betiği.
- `tarih9_3d_glb/` — 6 adet hazır 3D `.glb` modeli (`diorama`, `mete_han`, `otag_yurt`, `piramit`, `roma_tapinagi`, `ziggurat`).

## Yerel Çalıştırma
```bash
python3 -m http.server 8000
```
Ardından tarayıcıda `http://127.0.0.1:8000/` adresini açın. (Doğrudan `index.html` dosyasına çift tıklayarak da açılabilir; Three.js r128 CDN bağlantısı gerektirir.)
