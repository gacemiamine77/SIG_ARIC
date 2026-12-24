<<<<<<< HEAD
<#
.SYNOPSIS
    Initialise complètement une base PostgreSQL / PostGIS SIG-ARIC depuis une base vide ou inexistante.
.DESCRIPTION
    Crée la base si elle n'existe pas, puis exécute dans l'ordre exact :
      1. Migrations 001..006
      2. Jeu pilote 001_demo_data.sql (sauf -SkipDemoData)
      3. Vues GeoServer (spatial.vw_gis_*)
      4. Vues et rôle lecture seule ArcGIS Pro / Enterprise (sauf -SkipArcGis)
      5. Contrôle d'intégrité verify_schema.sql (si le jeu pilote est chargé)
    Aucun mot de passe n'est stocké dans ce script.
.EXAMPLE
    .\database\scripts\init_db.ps1 -DbName sigaric_demo
.EXAMPLE
    .\database\scripts\init_db.ps1 -DbName sigaric_prod -SkipDemoData
#>
param(
    [string]$DbHost = "localhost",
    [int]$Port = 5432,
    [string]$User = "postgres",
    [string]$DbName = "sigaric_demo",
    [switch]$SkipDemoData,
    [switch]$SkipArcGis,
    [switch]$SkipVerify
)

$ErrorActionPreference = "Stop"

# Validation stricte du nom de base (évite toute injection SQL dans CREATE DATABASE)
if ($DbName -notmatch '^[a-zA-Z_][a-zA-Z0-9_]*$') {
    throw "Nom de base invalide : '$DbName'. Utilisez uniquement lettres, chiffres et underscore."
}

# Localisation automatique de psql.exe (PATH ou dossier standard PostgreSQL sous Windows)
$psqlCmd = Get-Command psql -ErrorAction SilentlyContinue
if ($psqlCmd) {
    $psql = $psqlCmd.Source
} else {
    $candidates = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending
    if (-not $candidates) {
        throw "psql.exe introuvable. Installez PostgreSQL ou ajoutez son dossier bin au PATH Windows."
    }
    $psql = $candidates[0].FullName
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Write-Host "SIG-ARIC - Initialisation PostgreSQL/PostGIS" -ForegroundColor Cyan
Write-Host "  Serveur : ${DbHost}:${Port} | Utilisateur : $User | Base : $DbName"
Write-Host "  psql    : $psql"
Write-Host ""

# Demande sécurisée du mot de passe (conservé uniquement en mémoire le temps de l'exécution)
$previousPgPassword = $env:PGPASSWORD
if ([string]::IsNullOrEmpty($env:PGPASSWORD)) {
    $securePwd = Read-Host "Mot de passe PostgreSQL pour '$User'" -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
    try {
        $env:PGPASSWORD = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

try {
    # 1. Vérifier si la base existe ; sinon la créer
    $existsQuery = "SELECT 1 FROM pg_database WHERE datname = '$DbName';"
    $exists = & $psql -h $DbHost -p $Port -U $User -d postgres -tAc $existsQuery
    if ($LASTEXITCODE -ne 0) {
        throw "Impossible de se connecter au serveur PostgreSQL (${DbHost}:${Port})."
    }

    if (("$exists").Trim() -ne "1") {
        Write-Host "[1/5] Création de la base '$DbName' (UTF8)..." -ForegroundColor Yellow
        & $psql -h $DbHost -p $Port -U $User -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$DbName`" ENCODING 'UTF8';"
        if ($LASTEXITCODE -ne 0) { throw "Échec lors de la création de la base '$DbName'." }
    } else {
        Write-Host "[1/5] Base '$DbName' déjà existante - poursuite de l'initialisation." -ForegroundColor Green
    }

    # Liste ordonnée des scripts SQL à exécuter
    $sqlSteps = @(
        "database/migrations/001_extensions_and_schemas.sql",
        "database/migrations/002_governance_and_territorial.sql",
        "database/migrations/003_taxonomy_inventory_spatial.sql",
        "database/migrations/004_network_assessment.sql",
        "database/migrations/005_simulation_resilience.sql",
        "database/migrations/006_views_and_integrity.sql"
    )

    if (-not $SkipDemoData) {
        $sqlSteps += "database/seeds/001_demo_data.sql"
    }

    $sqlSteps += "database/scripts/geoserver_views.sql"

    if (-not $SkipArcGis) {
        $sqlSteps += "arcgis-pro-addin/sql/arcgis_enterprise_setup.sql"
    }

    if (-not $SkipVerify -and -not $SkipDemoData) {
        $sqlSteps += "database/scripts/verify_schema.sql"
    } elseif (-not $SkipVerify -and $SkipDemoData) {
        Write-Host "  (verify_schema.sql ignoré car -SkipDemoData est actif : les contrôles du jeu pilote nécessitent les données de démo.)" -ForegroundColor DarkGray
    }

    # 2. Exécution séquentielle stricte
    $total = $sqlSteps.Count
    for ($i = 0; $i -lt $total; $i++) {
        $relPath = $sqlSteps[$i]
        $fullPath = Join-Path $repoRoot ($relPath -replace '/', '\')
        if (-not (Test-Path $fullPath)) {
            throw "Fichier SQL introuvable : $fullPath"
        }

        Write-Host ("[{0}/{1}] Exécution de {2}..." -f ($i + 1), $total, $relPath) -ForegroundColor Cyan
        & $psql -h $DbHost -p $Port -U $User -d $DbName -v ON_ERROR_STOP=1 -f $fullPath
        if ($LASTEXITCODE -ne 0) {
            throw "Échec dans le script SQL : $relPath"
        }
    }

    Write-Host ""
    Write-Host "SUCCES : Base '$DbName' initialisée avec succès ($total scripts exécutés)." -ForegroundColor Green
    if (-not $SkipArcGis) {
        Write-Host "Pensez à définir un mot de passe fort pour le rôle ArcGIS lecture seule :" -ForegroundColor Yellow
        Write-Host "  ALTER ROLE sigaric_arcgis_ro WITH PASSWORD '<MOT_DE_PASSE_FORT>';"
    }
}
finally {
    if ($null -eq $previousPgPassword) {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    } else {
        $env:PGPASSWORD = $previousPgPassword
    }
}
=======
﻿<#
.SYNOPSIS
    Initialise complètement une base PostgreSQL / PostGIS SIG-ARIC depuis une base vide ou inexistante.
.DESCRIPTION
    Crée la base si elle n'existe pas, puis exécute dans l'ordre exact :
      1. Migrations 001..006
      2. Jeu pilote 001_demo_data.sql (sauf -SkipDemoData)
      3. Vues GeoServer (spatial.vw_gis_*)
      4. Vues et rôle lecture seule ArcGIS Pro / Enterprise (sauf -SkipArcGis)
      5. Contrôle d'intégrité verify_schema.sql (si le jeu pilote est chargé)
    Aucun mot de passe n'est stocké dans ce script.
.EXAMPLE
    .\database\scripts\init_db.ps1 -DbName sigaric_demo
.EXAMPLE
    .\database\scripts\init_db.ps1 -DbName sigaric_prod -SkipDemoData
#>
param(
    [string]$DbHost = "localhost",
    [int]$Port = 5432,
    [string]$User = "postgres",
    [string]$DbName = "sigaric_demo",
    [switch]$SkipDemoData,
    [switch]$SkipArcGis,
    [switch]$SkipVerify
)

$ErrorActionPreference = "Stop"

# Validation stricte du nom de base (évite toute injection SQL dans CREATE DATABASE)
if ($DbName -notmatch '^[a-zA-Z_][a-zA-Z0-9_]*$') {
    throw "Nom de base invalide : '$DbName'. Utilisez uniquement lettres, chiffres et underscore."
}

# Localisation automatique de psql.exe (PATH ou dossier standard PostgreSQL sous Windows)
$psqlCmd = Get-Command psql -ErrorAction SilentlyContinue
if ($psqlCmd) {
    $psql = $psqlCmd.Source
} else {
    $candidates = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending
    if (-not $candidates) {
        throw "psql.exe introuvable. Installez PostgreSQL ou ajoutez son dossier bin au PATH Windows."
    }
    $psql = $candidates[0].FullName
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Write-Host "SIG-ARIC - Initialisation PostgreSQL/PostGIS" -ForegroundColor Cyan
Write-Host "  Serveur : ${DbHost}:${Port} | Utilisateur : $User | Base : $DbName"
Write-Host "  psql    : $psql"
Write-Host ""

# Demande sécurisée du mot de passe (conservé uniquement en mémoire le temps de l'exécution)
$previousPgPassword = $env:PGPASSWORD
if ([string]::IsNullOrEmpty($env:PGPASSWORD)) {
    $securePwd = Read-Host "Mot de passe PostgreSQL pour '$User'" -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
    try {
        $env:PGPASSWORD = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

try {
    # 1. Vérifier si la base existe ; sinon la créer
    $existsQuery = "SELECT 1 FROM pg_database WHERE datname = '$DbName';"
    $exists = & $psql -h $DbHost -p $Port -U $User -d postgres -tAc $existsQuery
    if ($LASTEXITCODE -ne 0) {
        throw "Impossible de se connecter au serveur PostgreSQL (${DbHost}:${Port})."
    }

    if (("$exists").Trim() -ne "1") {
        Write-Host "[1/5] Création de la base '$DbName' (UTF8)..." -ForegroundColor Yellow
        & $psql -h $DbHost -p $Port -U $User -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$DbName`" ENCODING 'UTF8';"
        if ($LASTEXITCODE -ne 0) { throw "Échec lors de la création de la base '$DbName'." }
    } else {
        Write-Host "[1/5] Base '$DbName' déjà existante - poursuite de l'initialisation." -ForegroundColor Green
    }

    # Liste ordonnée des scripts SQL à exécuter
    $sqlSteps = @(
        "database/migrations/001_extensions_and_schemas.sql",
        "database/migrations/002_governance_and_territorial.sql",
        "database/migrations/003_taxonomy_inventory_spatial.sql",
        "database/migrations/004_network_assessment.sql",
        "database/migrations/005_simulation_resilience.sql",
        "database/migrations/006_views_and_integrity.sql"
    )

    if (-not $SkipDemoData) {
        $sqlSteps += "database/seeds/001_demo_data.sql"
    }

    $sqlSteps += "database/scripts/geoserver_views.sql"

    if (-not $SkipArcGis) {
        $sqlSteps += "arcgis-pro-addin/sql/arcgis_enterprise_setup.sql"
    }

    if (-not $SkipVerify -and -not $SkipDemoData) {
        $sqlSteps += "database/scripts/verify_schema.sql"
    } elseif (-not $SkipVerify -and $SkipDemoData) {
        Write-Host "  (verify_schema.sql ignoré car -SkipDemoData est actif : les contrôles du jeu pilote nécessitent les données de démo.)" -ForegroundColor DarkGray
    }

    # 2. Exécution séquentielle stricte
    $total = $sqlSteps.Count
    for ($i = 0; $i -lt $total; $i++) {
        $relPath = $sqlSteps[$i]
        $fullPath = Join-Path $repoRoot ($relPath -replace '/', '\')
        if (-not (Test-Path $fullPath)) {
            throw "Fichier SQL introuvable : $fullPath"
        }

        Write-Host ("[{0}/{1}] Exécution de {2}..." -f ($i + 1), $total, $relPath) -ForegroundColor Cyan
        & $psql -h $DbHost -p $Port -U $User -d $DbName -v ON_ERROR_STOP=1 -f $fullPath
        if ($LASTEXITCODE -ne 0) {
            throw "Échec dans le script SQL : $relPath"
        }
    }

    Write-Host ""
    Write-Host "SUCCES : Base '$DbName' initialisée avec succès ($total scripts exécutés)." -ForegroundColor Green
    if (-not $SkipArcGis) {
        Write-Host "Pensez à définir un mot de passe fort pour le rôle ArcGIS lecture seule :" -ForegroundColor Yellow
        Write-Host "  ALTER ROLE sigaric_arcgis_ro WITH PASSWORD '<MOT_DE_PASSE_FORT>';"
    }
}
finally {
    if ($null -eq $previousPgPassword) {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    } else {
        $env:PGPASSWORD = $previousPgPassword
    }
}
>>>>>>> aac4461a9bf867f33bdc92ff0ac03dc87426b3ce
