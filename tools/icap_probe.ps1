param(
    [Parameter(Mandatory = $true)]
    [string]$Server,
    [int]$Port = 1344,
    [string]$Service = 'masp',
    [ValidateSet('Options', 'Clean', 'Eicar')]
    [string]$Mode = 'Clean',
    [int]$TimeoutSeconds = 60
)

$ErrorActionPreference = 'Stop'
$ascii = [System.Text.Encoding]::ASCII
$crlf = "`r`n"

function Invoke-Icap([string]$Request) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $connection = $client.ConnectAsync($Server, $Port)
        if (-not $connection.Wait(5000)) {
            throw "TCP connection to ${Server}:$Port timed out."
        }
        $stream = $client.GetStream()
        $stream.ReadTimeout = $TimeoutSeconds * 1000
        $stream.WriteTimeout = 5000
        $requestBytes = $ascii.GetBytes($Request)
        $stream.Write($requestBytes, 0, $requestBytes.Length)

        $response = [System.IO.MemoryStream]::new()
        $buffer = [byte[]]::new(4096)
        while ($response.Length -lt 1048576) {
            try {
                $count = $stream.Read($buffer, 0, $buffer.Length)
            } catch [System.IO.IOException] {
                if ($response.Length -eq 0) { throw }
                break # The ICAP server keeps the connection open after replying.
            }
            if ($count -eq 0) { break }
            $response.Write($buffer, 0, $count)
            $stream.ReadTimeout = 1000
        }
        if ($response.Length -eq 0) { throw 'The ICAP server closed the connection without a response.' }
        return $ascii.GetString($response.ToArray())
    } finally {
        $client.Dispose()
    }
}

$uri = 'icap://{0}:{1}/{2}' -f $Server, $Port, $Service
$optionsRequest = "OPTIONS $uri ICAP/1.0${crlf}Host: ${Server}:$Port${crlf}${crlf}"
try {
    $optionsResponse = Invoke-Icap $optionsRequest
    $optionsStatus = ($optionsResponse -split $crlf, 2)[0]
    Write-Output "OPTIONS $optionsStatus"
    if ($optionsStatus -notmatch '^ICAP/1\.0 200\b') { exit 1 }
    if ($Mode -eq 'Options') { exit 0 }

    if ($Mode -eq 'Eicar') {
        $filename = 'eicar.com'
        $content = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
    } else {
        $filename = 'masp-icap-test.txt'
        $content = 'A harmless ICAP connectivity test.'
    }
    $bodyLength = $ascii.GetByteCount($content)
    $httpHeader = "PUT /$filename HTTP/1.1${crlf}Host: test${crlf}Content-Type: application/octet-stream${crlf}Content-Length: $bodyLength${crlf}${crlf}"
    $offset = $ascii.GetByteCount($httpHeader)
    $chunk = ('{0:X}' -f $bodyLength) + $crlf + $content + $crlf + '0' + $crlf + $crlf
    $request = "REQMOD $uri ICAP/1.0${crlf}Host: ${Server}:$Port${crlf}Allow: 204${crlf}Encapsulated: req-hdr=0, req-body=$offset${crlf}${crlf}" + $httpHeader + $chunk
    $scanResponse = Invoke-Icap $request
    $scanStatus = ($scanResponse -split $crlf, 2)[0]
    $allowed = $scanStatus -match '^ICAP/1\.0 204\b'
    $blocked = $scanStatus -match '^ICAP/1\.0 200\b' -and $scanResponse -match 'HTTP/1\.[01] 403\b'
    $verdict = if ($allowed) { 'ALLOW' } elseif ($blocked) { 'BLOCK' } else { 'UNEXPECTED' }
    Write-Output "REQMOD $verdict ($scanStatus) [$filename]"
    if (($Mode -eq 'Clean' -and $allowed) -or ($Mode -eq 'Eicar' -and $blocked)) { exit 0 }
    exit 1
} catch {
    Write-Error $_
    exit 1
}
