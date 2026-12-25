# الفصل الخامس: المعطيات وقاعدة البيانات الجغرافية

يعرض هذا الفصل مصادر المعطيات ومعايير هيكلتها، ثم يشخّص القاعدة الأصلية، ويقدّم القاعدة التشغيلية التي يعمل بها الإصدار الأول، والنموذج المرجعي الموسّع الذي تتجه إليه المراحل اللاحقة، وينتهي بقواعد الجودة الموحّدة.

## 5.1 مصادر المعطيات

تُعطى الأولوية للمصادر الرسمية الجزائرية (الفصل الثاني، القسم 2.4)، وتُستعمل المصادر المفتوحة للاستكمال والتحقق.

| مجموعة المعطيات | المصدر الجزائري | المصدر المفتوح المكمّل | الدور في التقييم |
| --- | --- | --- | --- |
| الحدود الإدارية | INCT، مصالح الولاية (القانون 19-12) | GADM | التجميع والخرائط |
| السكان | الديوان الوطني للإحصائيات، مديرية البرمجة ومتابعة الميزانية | WorldPop، GHSL | CRI_01 |
| الارتفاعات | INCT | Copernicus DEM 30 م، SRTM | مناطق الغمر وصعود المياه |
| الغطاء الأرضي والصور | ASAL (Alsat) | ESA WorldCover 10 م، Sentinel-2 | التحقق من المواقع |
| منشآت الطاقة وشبكاتها | سونلغاز، سوناطراك، مديرية الطاقة | OpenStreetMap، Global Energy Monitor | DS_Actifs، DS_Reseaux |
| منشآت المياه والتطهير | الجزائرية للمياه، الديوان الوطني للتطهير، مديرية الموارد المائية، ANRH | | DS_Actifs، DS_Reseaux |
| الاتصالات | اتصالات الجزائر | OpenStreetMap | DS_Actifs، DS_Reseaux |
| الصحة | مديرية الصحة والسكان | OpenStreetMap | DS_Actifs |
| النقل والطرق | مديرية الأشغال العمومية | OpenStreetMap | DS_Reseaux، RES_01 |
| روابط الاعتمادية | مقابلات مع المشغّلين | | CRI_03، DEP_02، الانقطاع المتسلسل |
| مناطق الخطر | الحماية المدنية، ANRH، ONM، مخطط تهيئة الولاية، دراسات جامعة ورقلة | JRC Global Flood Maps، Copernicus EMS | EXP_01 |
| سجل الحوادث | الحماية المدنية، سجلات المشغّلين | EM-DAT | FC_Incidents، التحقق |
| وسائل النجدة | مديرية الحماية المدنية | | RES_01 |

## 5.2 المعايير المعتمدة في الهيكلة

- **البيانات الوصفية:** ISO 19115-1 لكل طبقة (المصدر، الدقة، التاريخ، نظام الإحداثيات).
- **النمذجة المفاهيمية:** ISO 19109 (قواعد مخطط التطبيق) وISO 19107 (المخطط المكاني).
- **نماذج البيانات القطاعية:** مواصفات INSPIRE للمواضيع: خدمات المرافق والخدمات الحكومية (US)، شبكات النقل (TN)، مناطق المخاطر الطبيعية (NZ)، المنشآت الإنتاجية والصناعية (PF).
- **التبادل:** معايير OGC (GeoPackage، WMS، WFS، OGC API Features) عند تبادل الطبقات غير الحساسة مع الهيئات.
- **نظام الإحداثيات:** WGS 84 / UTM 31N (EPSG:32631) للتخزين والحساب، وWGS 84 (EPSG:4326) للتبادل. المعطيات الجزائرية القديمة بمرجع Nord Sahara 1959 تُحوَّل عند الاستيراد.
- **التخزين:** File Geodatabase في ArcGIS Pro، مع Domains وEditor Tracking وGlobalID.

## 5.3 تشخيص القاعدة الأصلية Resilience_IC.gdb

قُرئت القاعدة الأصلية (نسخة 9 ديسمبر 2026) بقارئ File Geodatabase مفتوح المصدر. وتلخص النتائج فيما يلي:

| العنصر | الوضع | القرار |
| --- | --- | --- |
| المحتوى | 6 مجموعات، 16 طبقة، 30 مجالاً، أسماء مستعارة بالعربية؛ الطبقات كلها فارغة (0 كيان) | التحقق من النسخة التي أُدخلت فيها المعطيات قبل أي معالجة |
| نظام الإحداثيات | جغرافي WGS 84 (EPSG:4326)، القياس بالدرجات | الإسقاط في UTM 31N (EPSG:32631) |
| الجداول والعلاقات | لا جداول غير مكانية، لا علاقات، لا GlobalID، لا تتبع للتعديلات، لا أنواع فرعية | إضافة GlobalID وEditor Tracking |
| حقول Ind_* | نتائج (Ind_Robustesse، Ind_Redondance، Ind_Reactivite، Ind_Recuperation) بلا معطيات خام تُحسب منها | حذفها، والإبقاء على Score_Resilience وNiveau_Resilience نتيجتين للمؤشرات الـ11 |
| حقول المؤشرات | 4 مؤشرات متوفرة أو قابلة للحساب، و1 جزئي، و6 تنقصها الحقول | إضافة 13 حقلاً لكل طبقة أصول |
| طبقة الاعتمادية | موجهة (ID_Source نحو ID_Dependant) مع مهلة التأثير ونسبة الاعتماد، بلا حقل البديل | إضافة Substitut |
| الحقول الإدارية | الولاية والبلدية نص حر | إدخال الرمز الرسمي بدل الاسم |
| تفرد ID_Actif | غير مضمون | ترميز موحد (مثل ENE-30-0001) وفحص آلي |
| المجالات | Type_Actif بلا مجال في 5 طبقات؛ D_Type_Energie يخلط النقاط والخطوط؛ 19 مجالاً لقطاعات غير مستعملة؛ Type_Incident وType_Moyen نص حر | معالجة لاحقة لا تمنع الحساب |
| الحساسية | لا يوجد حقل لحساسية المعطى | إضافة Niveau_Sensibilite بقيمة افتراضية «مقيد» |

**نقاط القوة:** حقول مشتركة موحدة في طبقات الأصول العشر، ومجالات مضبوطة للطابع والحرجية والحالة، وأنواع أصول مأخوذة من تصنيف وطني مفصل (24 قطاعاً)، وطبقة اعتمادية موجهة، وهي الأساس الصحيح لحساب الحرجية والاعتمادية.

**التحقق من المؤشرات الـ11 في القاعدة الأصلية:**

| الرمز | الوضع في القاعدة الأصلية | الإجراء |
| --- | --- | --- |
| EXP_01 | قابل للحساب من FC_Zones_Alea.Niveau_Alea | ربط مكاني، والنتيجة في Niveau_Alea_Site |
| CRI_01 | غير موجود | إضافة Pop_Desservie |
| CRI_03 | موجود: Nb_Dependants | يُحسب من FC_Liens_Dependance |
| ROB_02 | غير موجود (Statut حالة تشغيل لا حالة مادية) | إضافة Etat_Physique |
| RED_03 | غير موجود | إضافة Secours_Energie |
| RES_01 | قابل للحساب من FC_Moyens_Secours | النتيجة في Temps_Acces_PC_min |
| RAP_02 | غير موجود | إضافة Delai_Retablissement_j |
| DEP_02 | جزئي: الروابط موجودة دون حقل البديل | إضافة Substitut وNb_Sans_Substitut |
| INT_02 | قابل للحساب هندسياً بعد الإسقاط | النتيجة في Nb_Voisins_500m |
| ORG_01 | غير موجود | إضافة Plan_Continuite |
| OBS_01 | غير موجود | إضافة Telesurveillance |

## 5.4 القاعدة التشغيلية Resilience_IC_UTM.gdb (الإصدار V1)

تنشئ أداة «تهيئة القاعدة» (السكريبت mettre_a_niveau_gdb.py) نسخة جديدة مُسقطة في UTM 31N، وتبقى القاعدة الأصلية نسخة احتياطية دون تعديل. تحذف الأداة الحقول الأربعة Ind_* إن كانت فارغة، وتضيف 4 مجالات و13 حقلاً لكل طبقة أصول والحقل Substitut لطبقة الاعتمادية وGlobalID وتتبع التعديلات، ثم تنتهي بفحص الجودة. النتيجة 6 مجموعات و16 طبقة و34 مجالاً، وتُكتب النتائج في حقول طبقات المنشآت نفسها.

### 5.4.1 المجموعات والطبقات

| المجموعة | الطبقات | الهندسة | الدور في التقييم |
| --- | --- | --- | --- |
| DS_Actifs | FC_Energie، FC_Eau، FC_Telecom، FC_Sante، FC_Transport، FC_Sites_Strategiques | نقاط (الأخيرة مضلعات) | وحدة التقييم وحقول المؤشرات |
| DS_Reseaux | FC_Lignes_Electriques، FC_Conduites_Eau، FC_Fibre_Optique، FC_Axes_Routiers | خطوط | الشبكات ومسارات الوصول |
| DS_Dependances | FC_Liens_Dependance | خطوط | CRI_03 وDEP_02 والانقطاع المتسلسل |
| DS_Alea_Risques | FC_Zones_Alea (مضلعات)، FC_Incidents (نقاط) | مضلعات / نقاط | EXP_01 وسجل الحوادث |
| DS_Intervention | FC_Moyens_Secours | نقاط | RES_01 |
| DS_Limites | FC_Wilaya، FC_Commune | مضلعات | التجميع والخرائط |

### 5.4.2 الحقول المشتركة لطبقات المنشآت العشر

كل طبقة في DS_Actifs وDS_Reseaux تحمل الحقول نفسها، مما يسمح بحساب موحّد:

ID_Actif، Nom_AR، Nom_FR، Secteur، Type_Actif، Operateur، Wilaya، Commune، Caractere، Criticite، Statut، Date_MAJ، Source، Nb_Dependants، Score_Resilience، Niveau_Resilience.

### 5.4.3 الحقول المضافة للمؤشرات (13 حقلاً لكل طبقة)

| الفئة | الحقل | النوع | المجال | المؤشر |
| --- | --- | --- | --- | --- |
| إدخال | Pop_Desservie | Long |  | CRI_01 |
| إدخال | Etat_Physique | Short | D_Etat_Physique (1-5) | ROB_02 |
| إدخال | Secours_Energie | Short | D_OuiNon (افتراضي 9) | RED_03 |
| إدخال | Delai_Retablissement_j | Double |  | RAP_02 |
| إدخال | Plan_Continuite | Short | D_OuiNon (افتراضي 9) | ORG_01 |
| إدخال | Telesurveillance | Short | D_OuiNon (افتراضي 9) | OBS_01 |
| محسوب | Niveau_Alea_Site | Short | 0-5 | EXP_01 |
| محسوب | Temps_Acces_PC_min | Double |  | RES_01 |
| محسوب | Nb_Sans_Substitut | Short |  | DEP_02 |
| محسوب | Nb_Voisins_500m | Short |  | INT_02 |
| نتيجة | Score_Criticite | Double | 0-100 | الدرجة |
| نتيجة | Priorite | Short | D_Priorite | الأولوية |
| حماية | Niveau_Sensibilite | Short | D_Sensibilite (افتراضي 3 «مقيد») |  |

ويُستعمل الحقل الموجود Nb_Dependants لـ CRI_03، ويُضاف لطبقة FC_Liens_Dependance الحقل **Substitut** (يوجد بديل: نعم / لا / غير معروف). اتجاه الرابط: ID_Source (المنشأة المزوِّدة) نحو ID_Dependant (المنشأة التابعة)، مع مهلة التأثير ونسبة الاعتماد.

### 5.4.4 المجالات المضافة

| المجال | القيم |
| --- | --- |
| D_OuiNon | 0 لا، 1 نعم، 9 غير معروف |
| D_Etat_Physique | 1 سيئة جداً، 2 سيئة، 3 متوسطة، 4 جيدة، 5 ممتازة |
| D_Priorite | 1 أولوية قصوى، 2 مراقبة وصيانة، 3 تحسين لاحق، 4 لا تدخل عاجل |
| D_Sensibilite | 1 عام، 2 داخلي، 3 مقيد، 4 سري |


## 5.5 النموذج المرجعي الموسّع GDB_Infrastructures_Critiques

القاعدة التشغيلية تكفي للمؤشرات الـ11. أما القاموس الكامل (40 مؤشراً) والسيناريوهات المتعددة ومنحنيات الهشاشة فتحتاج نموذجاً أوسع، يحافظ على الأسماء الفرنسية والمجموعات القطاعية ويضيف فهرساً مركزياً للأصول وجداول للسيناريوهات والمؤشرات. هذا النموذج هو وجهة المراحل اللاحقة، ويُنشأ بسكربت مستقل.

### 5.5.1 الكيانات المفاهيمية

| الكيان | السمات الأساسية | الدور | ما يقابله في النموذج |
| --- | --- | --- | --- |
| المنشأة (Asset) | المعرّف، القطاع، النوع، الهندسة، السعة، السكان المخدومون، سنة الإنجاز، قواعد البناء، الطاقة الاحتياطية، المشغّل، الحالة | وحدة التقييم | طبقات الأصول وIndex_Actifs |
| العقدة والقوس (Network) | معرّفات العقد والأقواس، الطول، السعة | الشبكات كرسوم بيانية | طبقات الشبكات (المرحلة 3) |
| الترابط (Dependency) | المصدر، الهدف، النوع (مادي، سيبراني، جغرافي، منطقي)، الدرجة، مهلة التحمل | نقل أثر التعطل بين القطاعات | Dependances وLiens_Dependance |
| سيناريو الخطر (Hazard Scenario) | نوع الخطر، فترة الرجوع، مقياس الشدة، المدة | شدة الخطر في كل موقع | Scenarios وExposition |
| منحنى الهشاشة (Fragility) | نوع الأصل، نوع الخطر، حالة الضرر، الوسيط، الانحراف | تحويل الشدة إلى احتمال ضرر | Fragilite وRetablissement |
| المؤشر والنتيجة (Indicator / Score) | القيمة الخام، القيمة المعيارية، الوزن، تاريخ الحساب | تخزين المؤشرات والنتائج | Indicateurs وScores |

### 5.5.2 مكوّنات النموذج

10 مجموعات معالم، و44 طبقة، و9 جداول، و9 علاقات، و21 نطاقاً.

| العنصر | المحتوى |
| --- | --- |
| المجموعات القطاعية السبع | DS_Energie، DS_Eau، DS_Sante، DS_Telecom، DS_Transport، DS_ProtectionCivile، DS_Alimentation |
| DS_Reference | حدود الولايات والبلديات ومنطقة الدراسة، مصدر الرموز الإدارية |
| DS_Aleas | الفيضان، الزلزال، الانزلاق، الحرائق، التلوث، وطبقة Incidents |
| DS_Analyse | Zones_Desservies، Liens_Dependance، Grille_Resilience (للنشر المجمَّع) |
| Index_Actifs | طبقة نقطية مركزية تجمع كل الأصول، ترتبط بها كل الجداول عبر ID_Actif |
| الجداول | Dependances، Scenarios، Exposition، Fragilite، Retablissement، Indicateurs_Def، Indicateurs، Scores، Actifs_NonSpatiaux |
| الحرجية | مصدرها الوحيد جدول Scores، والحقل في الطبقة نسخة للعرض |
| التتبع والجودة | GlobalID وEditor Tracking، والحقلان Qualite_Donnee وPhase_Saisie |

### 5.5.3 البنية العامة

```text
GDB_Infrastructures_Critiques.gdb          (WGS 84 / UTM de la zone)
├── DS_Reference          limites, zone d'étude, zones humides        [جديد]
├── DS_Energie            centrales, postes, lignes, dispatching, gaz, canalisations, dépôts
├── DS_Eau                ressources, stations, pompage, réservoirs, conduites, STEP, CET
├── DS_Sante              hôpitaux, centres de santé
├── DS_Telecom            centraux, relais, fibre
├── DS_Transport          routes, ouvrages d'art, voies ferrées, gares, ports, aéroports
├── DS_ProtectionCivile   unités, abris
├── DS_Alimentation       silos, entrepôts, coopératives
├── DS_Aleas              inondation, séisme, glissement, feux, pollution, Incidents   [جديد]
├── DS_Analyse            Zones_Desservies, Liens_Dependance, Grille_Resilience        [جديد]
├── Index_Actifs          pivot : un point par actif, clé ID_Actif                    [جديد]
├── Rasters               RAS_MNT, RAS_Inondation_T100, RAS_PGA_T475, RAS_Population
└── Tables                Dependances, Indicateurs, Scores
                          + Scenarios, Exposition, Fragilite, Retablissement,
                            Indicateurs_Def, Actifs_NonSpatiaux                      [جديد]
```

كل طبقات الأصول في المجموعات القطاعية تحمل الحقول المشتركة نفسها (القسم 5.5.5)، وكل الجداول ترتبط بـ Index_Actifs عبر ID_Actif (القسم 5.5.8).

### 5.5.4 الطبقات

44 طبقة: 43 في المجموعات وIndex_Actifs في جذر القاعدة. 30 منها طبقات أصول تحمل الحقول المشتركة، و21 تُعبَّأ في المرحلة التجريبية.

| المجموعة | الطبقة | الاسم المستعار | الهندسة | المرحلة |
| --- | --- | --- | --- | --- |
| DS_Reference | Ref_ZoneEtude | منطقة الدراسة | مضلع | 1 |
| DS_Reference | Ref_Wilaya | الولايات | مضلع | 1 |
| DS_Reference | Ref_Commune | البلديات | مضلع | 1 |
| DS_Reference | Ref_ZonesHumides | المناطق الرطبة | مضلع | 2 |
| DS_Energie | Energie_Centrales | محطات توليد الكهرباء | نقطة | 1 |
| DS_Energie | Energie_Postes | محطات التحويل | نقطة | 1 |
| DS_Energie | Energie_Lignes | خطوط النقل والتوزيع | خط | 1 |
| DS_Energie | Energie_Dispatching | مراكز التوزيع والتحكم | نقطة | 1 |
| DS_Energie | Energie_Gaz | منشآت الغاز | نقطة | 2 |
| DS_Energie | Energie_Canalisations | أنابيب الغاز والمحروقات | خط | 2 |
| DS_Energie | Energie_DepotsCarburant | مستودعات المحروقات | نقطة | 2 |
| DS_Eau | Eau_Ressources | مصادر المياه | نقطة | 1 |
| DS_Eau | Eau_Stations | محطات المعالجة والتصفية | نقطة | 1 |
| DS_Eau | Eau_StationsPompage | محطات الضخ | نقطة | 1 |
| DS_Eau | Eau_Reservoirs | الخزانات | نقطة | 1 |
| DS_Eau | Eau_Conduites | قنوات الجلب | خط | 1 |
| DS_Eau | Eau_STEP | محطات التطهير | نقطة | 2 |
| DS_Eau | Eau_CET | مراكز الردم التقني | مضلع | 2 |
| DS_Sante | Sante_Hopitaux | المستشفيات | نقطة | 2 |
| DS_Sante | Sante_Centres | المراكز الصحية | نقطة | 2 |
| DS_Telecom | Telecom_Centraux | المبادلات ومراكز البيانات | نقطة | 2 |
| DS_Telecom | Telecom_Relais | محطات الترحيل | نقطة | 2 |
| DS_Telecom | Telecom_Fibre | الألياف البصرية | خط | 2 |
| DS_Transport | Transport_Routes | الطرق | خط | 1 |
| DS_Transport | Transport_OuvragesArt | الجسور والمنشآت الفنية | نقطة | 1 |
| DS_Transport | Transport_VoiesFerrees | السكك الحديدية | خط | 2 |
| DS_Transport | Transport_Gares | المحطات | نقطة | 2 |
| DS_Transport | Transport_Ports | الموانئ | مضلع | 2 |
| DS_Transport | Transport_Aeroports | المطارات | مضلع | 2 |
| DS_ProtectionCivile | PC_Unites | وحدات الحماية المدنية | نقطة | 1 |
| DS_ProtectionCivile | PC_Abris | مراكز الإيواء | نقطة | 2 |
| DS_Alimentation | Alim_Silos | مخازن الحبوب | نقطة | 2 |
| DS_Alimentation | Alim_Entrepots | المستودعات والتبريد | نقطة | 2 |
| DS_Alimentation | Alim_Cooperatives | التعاونيات | نقطة | 2 |
| DS_Aleas | Alea_Inondation | مناطق الفيضان | مضلع | 1 |
| DS_Aleas | Alea_Seisme | المناطق الزلزالية | مضلع | 1 |
| DS_Aleas | Alea_Glissement | مناطق الانزلاق | مضلع | 2 |
| DS_Aleas | Alea_FeuxForet | مناطق خطر الحرائق | مضلع | 2 |
| DS_Aleas | Alea_Pollution | مناطق التلوث | مضلع | 2 |
| DS_Aleas | Incidents | سجل الحوادث والانقطاعات | نقطة | 1 |
| DS_Analyse | Zones_Desservies | المناطق المخدومة | مضلع | 1 |
| DS_Analyse | Liens_Dependance | روابط الاعتمادية | خط | 1 |
| DS_Analyse | Grille_Resilience | شبكة الصمود المجمّعة | مضلع | 3 |
| (الجذر) | Index_Actifs | فهرس الأصول | نقطة | 1 |

الأنواع الفرعية (Sous-types) على الحقل Type_Actif في 7 طبقات: Energie_Centrales، Energie_Postes، Eau_Ressources، Transport_Routes، Transport_OuvragesArt، Sante_Hopitaux، PC_Unites. تُضاف لبقية الطبقات حسب تصنيفات المشغّلين.

### 5.5.5 الحقول المشتركة لطبقات الأصول

تُحفظ الحقول الأصلية بأسمائها، مع تحويل Wilaya / Commune إلى رموز، وإضافة 15 حقلاً تغذي المؤشرات مباشرة (المتانة، التكرار، الرصد، الجودة، المرحلة).

| الحقل | النوع | الاسم المستعار | النطاق | القيمة الافتراضية |
| --- | --- | --- | --- | --- |
| ID_Actif | Text (20) | معرّف الأصل |  |  |
| Nom | Text (150) | الاسم |  |  |
| Nom_Fr | Text (150) | الاسم بالفرنسية |  |  |
| Secteur | Text (3) | القطاع | dom_Secteur | حسب الطبقة |
| Type_Actif | Short | نوع الأصل | نوع فرعي |  |
| Code_Wilaya | Text (2) | رمز الولاية |  |  |
| Code_Commune | Text (4) | رمز البلدية |  |  |
| Etat | Short | الحالة | dom_Etat | 1 |
| Etat_Physique | Short | الحالة المادية | dom_EtatPhysique |  |
| Criticite | Short | درجة الحرجية | dom_Criticite |  |
| Strategique | Short | استراتيجي | dom_OuiNon | 0 |
| Capacite | Double | الطاقة الاسمية |  |  |
| Unite_Capacite | Text (10) | وحدة الطاقة | dom_UniteCapacite |  |
| Pop_Desservie | Long | السكان المخدومون |  |  |
| Annee_Service | Short | سنة دخول الخدمة |  |  |
| Norme | Short | قواعد البناء | dom_Norme | 9 |
| Redondance | Short | التكرار | dom_Redondance | 9 |
| Nb_Alternatives | Short | عدد البدائل |  |  |
| Secours_Energie | Short | مصدر طاقة احتياطي | dom_OuiNon | 9 |
| Autonomie_h | Double | الاستقلالية (ساعات) |  |  |
| Plan_Continuite | Short | خطة استمرارية | dom_OuiNon | 9 |
| Telesurveillance | Short | مراقبة عن بعد | dom_OuiNon | 9 |
| Delai_Retablissement_j | Double | مهلة الاستعادة (أيام) |  |  |
| Operateur | Text (100) | المشغّل |  |  |
| Source | Text (100) | المصدر |  |  |
| Date_MAJ | Date | تاريخ صلاحية المعطى |  |  |
| Qualite_Donnee | Short | جودة المعطيات | dom_QualiteDonnee |  |
| Niveau_Sensibilite | Short | مستوى الحساسية | dom_Sensibilite | 2 |
| Phase_Saisie | Short | مرحلة الإدخال | dom_Phase | 1 |
| Score_Resilience | Double | مؤشر الصمود (للعرض) |  |  |

المعطيات الناقصة: الحقل الفارغ يبقى NULL ولا يُملأ بصفر، والقيمة 9 «غير معروف» تُستعمل حين يُسأل المشغّل ولا يعرف. Date_MAJ هو تاريخ صلاحية المعطى في مصدره، أما تاريخ آخر تعديل داخل القاعدة فيسجله Editor Tracking تلقائياً.

### 5.5.6 النطاقات (Domaines)

21 نطاقاً برموز قصيرة ثابتة وأوصاف بالعربية (تظهر في ArcGIS Pro بدل الرموز).

| النطاق | النوع | القيم (رمز وصف) |
| --- | --- | --- |
| dom_Secteur | Text | ENE الطاقة، EAU المياه، SAN الصحة، TEL الاتصالات، TRA النقل، PCV الحماية المدنية، ALI التغذية |
| dom_Etat | Short | 1 في الخدمة، 2 متدهورة، 3 خارج الخدمة، 4 قيد الإنجاز |
| dom_Criticite | Short | 1 ضعيفة، 2 محدودة، 3 متوسطة، 4 عالية، 5 حيوية وطنياً |
| dom_OuiNon | Short | 0 لا، 1 نعم، 9 غير معروف |
| dom_Redondance | Short | 0 لا يوجد، 1 جزئي، 2 N-1، 9 غير معروف |
| dom_EtatPhysique | Short | 1 سيئة، 2 متدهورة، 3 مقبولة، 4 جيدة، 5 ممتازة |
| dom_Norme | Short | 1 قبل RPA 99، 2 RPA 99، 3 RPA 99/2003، 9 غير معروف |
| dom_QualiteDonnee | Short | 1 رسمي من المشغّل، 2 مسح ميداني، 3 مصدر مفتوح، 4 مقدَّر |
| dom_Sensibilite | Short | 1 عام، 2 استعمال داخلي، 3 نشر محدود، 4 سري |
| dom_Phase | Short | 1 المرحلة التجريبية، 2 التوسع القطاعي، 3 التحليل الشبكي |
| dom_UniteCapacite | Text | MW ميغاواط، MVA ميغافولط أمبير، m3_j متر مكعب/يوم، LIT سرير، VEH_J مركبة/يوم، T طن |
| dom_TypeAlea | Text | INO فيضان، SEI زلزال، GLI انزلاق، FEU حريق غابات، POL تلوث، SEC جفاف، TEC حادث تقني، CYB هجوم سيبراني |
| dom_NiveauAlea | Short | 1 ضعيف، 2 متوسط، 3 مرتفع، 4 مرتفع جداً |
| dom_TypeRessource | Text | ELEC كهرباء، EAU ماء، CARB وقود، TELECOM اتصالات، DONNEES معطيات، TRANSP نقل، PERS مستخدمون، PIECES قطع غيار |
| dom_TypeInterdep | Short | 1 مادي، 2 سيبراني، 3 جغرافي، 4 منطقي (Rinaldi et al. 2001) |
| dom_Degre | Short | 1 ضعيفة، 2 متوسطة، 3 قوية |
| dom_Confiance | Short | 1 موثقة، 2 مصرَّح بها من المشغّل، 3 مقابلة، 4 مفترضة |
| dom_EtatDommage | Short | 0 لا ضرر، 1 طفيف، 2 متوسط، 3 شديد، 4 انهيار كامل |
| dom_Dimension | Text | ROB المتانة، RED التكرار، RES الموارد، RAP سرعة التعافي، DEP الاعتمادية، INT الترابط، ORG التنظيم والحوكمة، OBS الرصد والمتابعة، EXP التعرض، VUL الهشاشة، CRI الحرجية، GLO الصمود الكلي |
| dom_StatutIndic | Short | 1 متوفر، 2 من الواجب تكوينه |
| dom_CategorieNS | Short | 1 نظام SCADA / مراقبة، 2 نظام معلومات، 3 فريق تدخل، 4 مخزون قطع، 5 عقد مساعدة متبادلة |

أبعاد dom_Dimension هي أبعاد الصمود الثمانية (من ROB إلى OBS)، مع إبقاء التعرض والهشاشة محورين منفصلين عن الصمود.

### 5.5.7 الجداول

#### الجدول Dependances (قلب التحليل)

كل سطر علاقة موجهة: ID_Amont يزوّد ID_Aval. تُحفظ الحقول الستة الأصلية، وتُضاف تسعة.

| الحقل | النوع | النطاق | الدور |
| --- | --- | --- | --- |
| ID_Dependance | Text (20) |  | معرّف العلاقة (جديد) |
| ID_Amont | Text (20) |  | الأصل المزوّد |
| ID_Aval | Text (20) |  | الأصل المعتمد |
| Type_Ressource | Text (10) | dom_TypeRessource | المورد المنقول |
| Type_Interdependance | Short | dom_TypeInterdep | مادي، سيبراني، جغرافي، منطقي (جديد) |
| Degre | Short | dom_Degre | الدرجة من 1 إلى 3 |
| Part_Fonction | Double |  | جزء وظيفة ID_Aval المفقود عند انقطاع المورد، من 0 إلى 1، لمحاكاة التتالي (جديد) |
| Delai_Tolerance_h | Double |  | مهلة التحمل قبل أن يصبح الأثر خطيراً |
| Substitut | Short | dom_OuiNon | وجود بديل |
| ID_Substitut | Text (20) |  | الأصل البديل (جديد) |
| Delai_Bascule_h | Double |  | زمن التحول إلى البديل (جديد) |
| Source | Text (100) |  | مصدر المعلومة (جديد) |
| Confiance | Short | dom_Confiance | موثقة، مصرّح بها، مقابلة، مفترضة (جديد) |
| Date_MAJ | Date |  | تاريخ التحديث (جديد) |
| Niveau_Sensibilite | Short | dom_Sensibilite | افتراضياً 3 «نشر محدود» (جديد) |

الترابط الجغرافي (منشآت متجاورة تتضرر معاً من الحدث نفسه) لا يُدخَل يدوياً: يُستنتج من Exposition لكل سيناريو. والطبقة Liens_Dependance تُرسم من هذا الجدول آلياً (XY To Line بين إحداثيات الطرفين في Index_Actifs).

#### الجداول الأخرى

| الجدول | الحقول | الدور |
| --- | --- | --- |
| Scenarios | ID_Scenario، Type_Alea، Periode_Retour_ans، Mesure_Intensite، Unite، Duree_Perturbation_h، Raster، Description | الصدمة ومدتها: «الصمود أمام ماذا ولكم من الوقت؟» |
| Exposition | ID_Actif، ID_Scenario، Intensite، Niveau_Alea، Etat_Dommage، Prob_Dommage | تقاطع الأصل مع الخطر واحتمال الضرر |
| Fragilite | ID_Courbe، Classe_Actif، Type_Alea، Etat_Dommage، Mediane، Beta، Source | معاملات منحنيات الهشاشة (مثل Hazus) |
| Retablissement | Classe_Actif، Etat_Dommage، Jours_50pct، Jours_100pct، Source | زمن الاستعادة حسب حالة الضرر |
| Indicateurs_Def | Code_Indicateur، Nom، Dimension، Definition، Question_Cle، Unite، Formule، Sens، Poids، Source_Donnees، Frequence_MAJ، Responsable، Seuil_Alerte، Statut، Secteurs | قاموس المؤشرات (بُعد، تعريف، سؤال، صيغة) ومعايير جودة المؤشر، مخزّنة في القاعدة |
| Indicateurs | ID_Actif، ID_Scenario، Code_Indicateur، Valeur_Brute، Valeur_Norm، Date_Calcul | قيم المؤشرات، سطر لكل أصل × مؤشر × سيناريو |
| Scores | ID_Actif، ID_Scenario، Dimension، Score، Nb_Indic_Manquants، Version_Ponderation، Date_Calcul | نتيجة كل بُعد، والحرجية (CRI) والصمود الكلي (GLO) في الجدول نفسه |
| Actifs_NonSpatiaux | ID_Element، ID_Actif، Categorie، Description، Capacite، Criticite، Niveau_Sensibilite | SCADA والفرق والمخزون المرتبطة بموقع |

Nb_Indic_Manquants يجسد قاعدة «المعطيات الناقصة ليست صفراً»: تظهر في الخريطة كمؤشر على ثقة النتيجة. وVersion_Ponderation يحفظ أثر الأوزان، لأنها مقترحات تتغير بعد استشارة الخبراء.

### 5.5.8 فئات العلاقات (كلها واحد إلى متعدد)

| العلاقة | الأصل (المفتاح) | الوجهة (المفتاح الخارجي) | النوع |
| --- | --- | --- | --- |
| REL_Actif_DepAmont | Index_Actifs (ID_Actif) | Dependances (ID_Amont) | بسيطة |
| REL_Actif_DepAval | Index_Actifs (ID_Actif) | Dependances (ID_Aval) | بسيطة |
| REL_Actif_Exposition | Index_Actifs (ID_Actif) | Exposition (ID_Actif) | مركبة |
| REL_Actif_Indicateurs | Index_Actifs (ID_Actif) | Indicateurs (ID_Actif) | مركبة |
| REL_Actif_Scores | Index_Actifs (ID_Actif) | Scores (ID_Actif) | مركبة |
| REL_Actif_NonSpatiaux | Index_Actifs (ID_Actif) | Actifs_NonSpatiaux (ID_Actif) | بسيطة |
| REL_Actif_Incidents | Index_Actifs (ID_Actif) | Incidents (ID_Actif) | بسيطة |
| REL_Scenario_Exposition | Scenarios (ID_Scenario) | Exposition (ID_Scenario) | بسيطة |
| REL_IndicDef_Indicateurs | Indicateurs_Def (Code_Indicateur) | Indicateurs (Code_Indicateur) | بسيطة |

العلاقة «المركبة» تحذف السجلات التابعة عند حذف الأصل؛ الترابط والحوادث بسيطة حتى لا يضيع التاريخ بحذف خاطئ.

### 5.5.9 السكربت وخطوات الإنشاء

السكربت creer_gdb_infrastructures_critiques.py ينشئ هذه الهيكلة كاملة بأسمائها الفرنسية، وهو المرجع الوحيد للمخطط: أي تعديل يُدخَل فيه أولاً ثم تُعاد القاعدة. فُحصت سلامة بنائه اللغوي، ولم يُجرَّب بعد داخل ArcGIS Pro.

1. عدّل كتلة CONFIG: المجلد DOSSIER وEPSG حسب نطاق UTM لمنطقة الدراسة.
1. شغّله من نافذة Python في ArcGIS Pro على مجلد تجريبي أولاً. ينشئ: 21 نطاقاً، 10 مجموعات، 44 طبقة، 7 أنواع فرعية، 9 جداول، GlobalID وتتبع التعديلات، 9 علاقات.
1. حمّل طبقات القطاعات الموجودة بـ Append، واملأ ID_Actif لكل أصل.
1. شغّل construire_index_actifs() لبناء Index_Actifs وكشف المعرّفات المكررة.
1. أدخل Dependances وScenarios وIndicateurs_Def، ثم احسب Exposition وIndicateurs وScores.

كل الأدوات المستعملة متاحة برخصة Standard.

## 5.6 قواعد المعطيات الموحّدة

تسري هذه القواعد على القاعدتين معاً:

1. **معرّف فريد** ID_Actif لكل منشأة، غير فارغ، بترميز موحد يجمع القطاع ورمز الولاية والرقم (مثل ENE-30-0001)، ويربط الطبقات بروابط الاعتمادية والنتائج. أداة فحص الجودة تكشف التكرار والفراغ.
2. **رمز إداري لا اسم** في حقلي الولاية والبلدية، لتفادي أخطاء الربط بسبب اختلاف الكتابة، ويُملآن بتقاطع مكاني.
3. **«غير معروف» = 9** في الحقول المرمّزة، وNULL في الحقول الرقمية، ولا يُملأ أي منهما بصفر.
4. **البيانات الوصفية** (ISO 19115-1): المصدر والتاريخ والدقة ونظام الإحداثيات لكل طبقة. والحقل Date_MAJ هو تاريخ صلاحية المعطى في مصدره، أما تاريخ آخر تعديل فيسجله Editor Tracking.
5. **السرية** (المرسوم الرئاسي 20-05 والقانون 09-04): حقل Niveau_Sensibilite لكل منشأة (1 عام، 2 داخلي، 3 مقيد، 4 سري). المستويان 3 و4 لا يظهران في أي نشر خارجي، ولا تُنشر روابط الاعتمادية ولا الإحداثيات الدقيقة للمواقع الحساسة.
6. **التتبع:** GlobalID وسجل التعديلات لمعرفة من عدّل ماذا ومتى.
7. **إعادة استعمال طبقات القطاعات:** تُحمّل بـ Append مع مطابقة الحقول بدل إعادة رسمها.

## 5.7 أولوية جمع المعطيات

1. طبقات المنشآت ومناطق الخطر ووسائل النجدة: تكفي لحساب EXP_01 وRES_01 وINT_02 آلياً.
2. روابط الاعتمادية مع الحقل Substitut، من مقابلات المشغّلين، تُستورد من جدول Excel.
3. الحقول الستة التي تتطلب الميدان أو المشغّل، قطاعاً بعد قطاع، بدءاً بالكهرباء.

## 5.8 مطابقة القاعدة مع النماذج المرجعية الدولية

لم تُبنَ القاعدة من فراغ: كل مجموعة فيها تقابل موضوعاً في نموذج دولي معتمد. يعرض هذا القسم المطابقة طبقةً بطبقة، ويبيّن ما أُخذ من كل نموذج وما كُيّف مع الواقع الجزائري. الغرض مزدوج: إثبات السند العلمي للهيكلة، وتسهيل تبادل المعطيات مستقبلاً مع أي منصة تعتمد هذه المعايير.

### 5.8.1 النماذج المعتمدة

| النموذج | الجهة | ما يُؤخذ منه |
| --- | --- | --- |
| INSPIRE، التنظيم (EU) 1089/2010، الملحق IV | الاتحاد الأوروبي | أنواع الكيانات وخصائصها للمرافق (US) والنقل (TN) ومناطق المخاطر الطبيعية (NZ) والمنشآت الإنتاجية (PF) |
| HIFLD (Homeland Infrastructure Foundation-Level Data) | وزارة الأمن الداخلي الأمريكية | تصنيف البنى الحيوية إلى قطاعات وفئات منشآت |
| Hazus | FEMA | تصنيف المنشآت الأساسية وشبكات الحياة (Lifelines)، ومنحنيات الهشاشة وزمن الاستعادة |
| ArcGIS Utility Network | Esri | نمذجة الشبكات: عُقد وأقواس وأجهزة، وعلاقات الربط والاحتواء، وتتبع الانقطاع |
| ISO 19115-1 وISO 19109 وISO 19107 | المنظمة الدولية للتقييس | البيانات الوصفية وقواعد مخطط التطبيق والمخطط المكاني |

### 5.8.2 مطابقة الطبقات

| عنصر القاعدة | المقابل في INSPIRE | المقابل في HIFLD / Hazus | التكييف الجزائري |
| --- | --- | --- | --- |
| FC_Energie (محطات التوليد والتحويل) | US: Appurtenance في شبكة الكهرباء (generator، substation، transformer) | HIFLD: Energy (Power Plants، Electric Substations)؛ Hazus: محطات التحويل والتوليد | المشغّل سونلغاز؛ منشآت المحروقات تُصنّف استراتيجية |
| منشآت المحروقات والقنوات | US: OilGasChemicalsPipe وAppurtenance (pump، storage، terminal) | HIFLD: Oil and Natural Gas | سوناطراك؛ مخطط الموقع الحساس (المرسوم 19-59) |
| FC_Lignes_Electriques | US: ElectricityCable (operatingVoltage، nominalVoltage) | HIFLD: Electric Power Transmission Lines | الجهد بوحدات سونلغاز |
| FC_Eau (آبار، ضخ، خزانات، معالجة) | US: Appurtenance في شبكة المياه (well، storage facility، treatment plant) | HIFLD: Water؛ Hazus: Potable Water System | الطبقة الألبية؛ المشغّل الجزائرية للمياه |
| FC_Conduites_Eau | US: WaterPipe (waterType، pipeDiameter، pressure) | Hazus: خطوط المياه | القانون 05-12 |
| شبكة التطهير (Eau_STEP في النموذج الموسّع) | US: SewerPipe وAppurtenance (pump) | Hazus: Waste Water System | الديوان الوطني للتطهير |
| FC_Telecom وFC_Fibre_Optique | US: شبكة من نوع telecommunications، Cable وDuct | HIFLD: Communications | اتصالات الجزائر؛ الترابط السيبراني |
| FC_Sante | US: GovernmentalService (serviceType = hospital) | HIFLD: Public Health؛ Hazus: Essential Facilities | تصنيف وزارة الصحة |
| FC_Moyens_Secours | US: GovernmentalService (fire station، civil protection site) | HIFLD: Emergency Services؛ Hazus: Essential Facilities | وحدات الحماية المدنية |
| FC_Transport وFC_Axes_Routiers | TN: RoadLink وRoadNode وAerodromeNode | HIFLD: Transportation؛ Hazus: Transportation Systems | الطرق الوطنية والولائية؛ مطار ورقلة |
| FC_Zones_Alea | NZ: HazardArea (typeOfHazard، likelihoodOfOccurrence، magnitudeOrIntensity) | | أخطار المادة 10 من القانون 04-20 |
| FC_Incidents | NZ: ObservedEvent (nameOfEvent، magnitudeOrIntensity) | | سجل الحماية المدنية |
| المنشأة المعرّضة ونتيجة التعرض (Exposition) | NZ: ExposedElement وVulnerabilityAssessment | Hazus: منحنيات الهشاشة | EXP_01 |
| Score_Criticite وPriorite | NZ: RiskZone (levelOfRisk) | | مصفوفة الأولوية (الفصل الرابع) |
| FC_Liens_Dependance / Dependances | لا مقابل مباشر | لا مقابل مباشر | إضافة المشروع: أنواع الترابط الأربعة (Rinaldi 2001) والبديل |
| FC_Wilaya وFC_Commune | AU: AdministrativeUnit | | الرموز الرسمية؛ القانون 19-12 |

### 5.8.3 مطابقة الحقول المشتركة

| حقل القاعدة | المقابل في INSPIRE | الملاحظة |
| --- | --- | --- |
| ID_Actif | inspireId | معرّف فريد ثابت |
| Statut / Etat | currentStatus | حالة الخدمة |
| Date_MAJ | validFrom / beginLifespanVersion | تاريخ صلاحية المعطى |
| Operateur | authorityRole | الجهة المشغّلة |
| Capacite | physicalCapacity | الطاقة الاسمية |
| Type_Actif | appurtenanceType / serviceType | نوع المنشأة |
| Niveau_Alea_Site | magnitudeOrIntensity | شدة الخطر في الموقع |
| Niveau_Sensibilite | لا مقابل | إضافة جزائرية (المرسوم الرئاسي 20-05) |

### 5.8.4 ما أُخذ وما كُيّف

- **أُخذ كما هو:** فصل المرافق عن الخدمات الحكومية، والتمييز بين الشبكة (خطوط) والمنشأة (عُقد)، وتمثيل الخطر بمنطقة لها نوع وشدة واحتمال، ومنطق الهشاشة والاستعادة من Hazus.
- **كُيّف:** الأسماء بالفرنسية والأسماء المستعارة بالعربية، والرموز الإدارية الجزائرية، والقواعد RPA 99/2003 في حقل Norme، وربط القطاعات بوحدات ORSEC، وقيمة «غير معروف» = 9.
- **أُضيف:** طبقة روابط الاعتمادية والبديل (لا يغطيها INSPIRE ولا HIFLD)، ومؤشرات الصمود الثمانية، وحقل الحساسية.
- **مؤجَّل إلى المرحلة 3:** نمذجة الشبكات الكهربائية والمائية بـ ArcGIS Utility Network (أجهزة وأقواس وعلاقات احتواء وتتبع آلي للانقطاع)، بعد التحقق من توافقها مع إصدار ArcGIS Pro ورخصته لدى المستخدم.

بهذه المطابقة تصبح القاعدة قابلة للتصدير نحو مخطط INSPIRE عبر GeoPackage أو OGC API Features، دون إعادة بنائها.
