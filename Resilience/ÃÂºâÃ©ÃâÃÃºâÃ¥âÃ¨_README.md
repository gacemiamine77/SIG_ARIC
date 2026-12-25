# مشروع صمود البنية التحتية الحرجة، ولاية ورقلة: الحزمة الكاملة

| المجلد | المحتوى |
| --- | --- |
| `01_Geodatabase/` | قاعدة البيانات الجغرافية الوحيدة للمشروع `Resilience_IC_UTM.gdb`، وسكريبت إكمالها في ArcGIS Pro |
| `02_Application_AddIn/` | التطبيقية: صندوق الأدوات `Toolbox/ResilienceIC.pyt`، ومصدر الـ Add-in بلغة C# (`ResilienceIC/`)، ودليل التثبيت `README_AR.md`، وصورة للواجهة |
| `04_Guide_Utilisation/` | **دليل استعمال التطبيقية** (Word وPDF): التثبيت، إدخال المعطيات، ثم كل أداة خطوة بخطوة، وحلول الأخطاء الشائعة. ابدأ به |
| `03_Methodologie/` | وثيقة المنهجية كاملة (Word وPDF)، ومصادرها فصلًا فصلًا (`sources_markdown/`)، وجدولا المؤشرات (Excel) |

## 1. قاعدة البيانات: `Resilience_IC_UTM.gdb`

هي بنية قاعدتك `Resilience_IC.gdb` نفسها، بعد تجهيزها كما تفعل أداة «تهيئة القاعدة» (الفقرة 5.4 من الوثيقة):

| ما بقي كما هو في قاعدتك | ما تغيّر |
| --- | --- |
| المجموعات الست: DS_Actifs، DS_Reseaux، DS_Dependances، DS_Alea_Risques، DS_Intervention، DS_Limites | الإسقاط: من WGS 84 الجغرافي إلى UTM 31N (EPSG:32631) |
| الطبقات الـ16 بأسمائها وهندستها | حذف الحقول الأربعة Ind_Robustesse وInd_Redondance وInd_Reactivite وInd_Recuperation (كانت فارغة) |
| كل الحقول الأخرى بأنواعها وأطوالها وأسمائها المستعارة العربية ومجالاتها | إضافة 13 حقلًا للمؤشرات في كل طبقة من طبقات المنشآت العشر |
| المجالات الـ32 | إضافة 4 مجالات: D_OuiNon وD_Etat_Physique وD_Priorite وD_Sensibilite |
| | إضافة الحقل Substitut إلى FC_Liens_Dependance |

القاعدة فارغة (0 كيان) وتنتظر إدخال المعطيات.

**خطوة واحدة في ArcGIS Pro قبل الإدخال:** شغّل `01_Geodatabase/finaliser_gdb.py` مرة واحدة (من نافذة Python أو propy.bat). يضيف هذا السكريبت القيم الافتراضية للحقول الرقمية (9 «غير معروف»، و3 «مقيد»)، ويضيف GlobalID وتتبع التعديلات، ثم يجري فحوص الجودة. هذه العناصر لا يكتبها إلا ArcGIS، لأن القاعدة أُنشئت ببرنامج GDAL.

بعدها لا حاجة لأداة «تهيئة القاعدة»: الـ Add-in يجد هذه القاعدة تلقائيًا.

`modele_etendu_phase_ulterieure/` يحتوي سكريبت النموذج المرجعي الموسّع (الفقرة 5.5 من الوثيقة). هذا النموذج للمراحل اللاحقة، وليس قاعدة ثانية للعمل الآن.

## 2. التطبيقية

| المجلد | المحتوى |
| --- | --- |
| `02_Application_AddIn/ResilienceIC/` | كود C# الكامل للـ Add-in مع ملف المشروع `ResilienceIC.csproj`: `Config.daml`، `Module1.cs`، `Commandes.cs`، `Eclairage.cs`، `CarteViewModel.cs`، `CarteView.xaml` و`CarteView.xaml.cs` |
| `02_Application_AddIn/esriAddinX/` | **الإضافة جاهزة للتثبيت**: `ResilienceIC_Pro3.3-3.6.esriAddinX` لـ ArcGIS Pro من 3.3 إلى 3.6، و`ResilienceIC_Pro3.7+.esriAddinX` لـ 3.7 فما فوق |
| `02_Application_AddIn/Toolbox/` | صندوق الأدوات `ResilienceIC.pyt` (11 أداة، منها «سيناريو خطر محدد» و«تحليل حساسية الأوزان») وسكريبتات Python للحساب |

**المسارات تلقائية:** لا يوجد أي مسار مكتوب في الكود. يجد الـ Add-in القاعدة `Resilience_IC_UTM.gdb` وصندوق الأدوات بنفسه، بالبحث في قواعد المشروع ثم في مجلد مشروع ArcGIS Pro ومجلده الأب. أبسط طريقة: فكّ الضغط، ثم أنشئ مشروع ArcGIS Pro داخل المجلد `Projet_Resilience_IC_Ouargla`، فيجد كل شيء دون أي اختيار. التفاصيل في `02_Application_AddIn/README_AR.md`.

للتشغيل:
1. جرّب صندوق الأدوات وحده: Catalog > Add Toolbox > `Toolbox/ResilienceIC.pyt`.
2. ثبّت الإضافة: أغلق ArcGIS Pro، وانقر مرتين على ملف `.esriAddinX` المناسب لإصدارك، ثم **Install Add-In**. عند فتح ArcGIS Pro يظهر تبويب «صمود البنية التحتية».

إذا لم يظهر التبويب: الإضافة غير موقّعة رقميًا، فافتح Project > Add-In Manager > Options واختر Load all Add-Ins without restrictions، ثم أعد التشغيل. لا حاجة لـ Visual Studio إلا إذا أردت تعديل الكود.

## 3. الوثيقة

`03_Methodologie/مشروع_صمود_البنية_التحتية_ورقلة.docx` و`.pdf`: الفصول الثمانية والخاتمة والملاحق والمراجع. شرح الأدوات الإحدى عشرة في القسمين 6.3 و7.2، والخريطة التوضيحية لسيناريو فيضان وادي مية (الشكل 6.1) في `figures/`.
