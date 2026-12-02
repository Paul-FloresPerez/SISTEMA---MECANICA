$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot '..\.cloud-tls'
if ((Test-Path (Join-Path $dir 'localhost.crt')) -or (Test-Path (Join-Path $dir 'localhost.key'))) { throw 'Los archivos TLS ya existen; no se sobrescriben.' }
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$rsa = [System.Security.Cryptography.RSA]::Create(2048)
try {
  $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=localhost', $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $san = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $san.AddDnsName('localhost')
  $request.CertificateExtensions.Add($san.Build())
  $cert = $request.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-5), [DateTimeOffset]::Now.AddDays(30))
  [System.IO.File]::WriteAllText((Join-Path $dir 'localhost.crt'), $cert.ExportCertificatePem())
  [System.IO.File]::WriteAllText((Join-Path $dir 'localhost.key'), $rsa.ExportPkcs8PrivateKeyPem())
  $cert.Dispose()
} finally { $rsa.Dispose() }
Write-Output 'Certificado local creado. No se instaló como entidad de confianza.'
