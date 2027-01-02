"""Haalt de Belgische bestuursgrenzen op uit Overture Maps (thema divisions, afgeleid van OpenStreetMap).

Leest met HTTP-ranges enkel de row groups rond Vlaanderen, dus geen volledige download.
Gebruik: python fetch.py <doelmap>     (vereist: pyarrow)
Schrijft <doelmap>/division.parquet en <doelmap>/division_area.parquet.
"""
import io
import os
import re
import sys
import urllib.request

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

RELEASE = "2026-12-16.0"
BASIS = "https://overturemaps-us-west-2.s3.amazonaws.com/"
PREFIX = f"release/{RELEASE}/theme=divisions/"
WEST, OOST, ZUID, NOORD = 2.5, 5.95, 50.65, 51.55


class HttpBestand(io.RawIOBase):
    """Leesbaar en doorzoekbaar bestand bovenop HTTP-range-requests."""

    def __init__(self, sleutel):
        self.url = BASIS + sleutel
        self.pos = 0
        kop = urllib.request.urlopen(urllib.request.Request(self.url, method="HEAD"))
        self.lengte = int(kop.headers["Content-Length"])

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, vanaf=0):
        self.pos = offset + (0, self.pos, self.lengte)[vanaf]
        return self.pos

    def read(self, n=-1):
        if n < 0:
            n = self.lengte - self.pos
        if n == 0:
            return b""
        verzoek = urllib.request.Request(
            self.url, headers={"Range": f"bytes={self.pos}-{self.pos + n - 1}"})
        for poging in range(4):
            try:
                data = urllib.request.urlopen(verzoek).read()
                break
            except OSError:
                if poging == 3:
                    raise
        self.pos += len(data)
        return data


def haal(soort, sleutels):
    delen = []
    for sleutel in sleutels:
        if f"/type={soort}/" not in sleutel:
            continue
        bestand = pq.ParquetFile(HttpBestand(sleutel))
        meta = bestand.metadata
        kolommen = [meta.schema.column(i).path for i in range(meta.num_columns)]
        index = {n: kolommen.index("bbox." + n) for n in ("xmin", "xmax", "ymin", "ymax")}
        for i in range(meta.num_row_groups):
            stat = {n: meta.row_group(i).column(k).statistics for n, k in index.items()}
            if (stat["xmin"].min <= OOST and stat["xmax"].max >= WEST
                    and stat["ymin"].min <= NOORD and stat["ymax"].max >= ZUID):
                tabel = bestand.read_row_group(i)
                tabel = tabel.filter(pc.equal(tabel["country"], "BE"))
                if tabel.num_rows:
                    delen.append(tabel)
    return pa.concat_tables(delen, promote_options="permissive")


def main():
    doel = sys.argv[1]
    os.makedirs(doel, exist_ok=True)
    lijst = urllib.request.urlopen(BASIS + "?list-type=2&prefix=" + PREFIX).read().decode()
    sleutels = re.findall("<Key>([^<]*)", lijst)
    for soort in ("division", "division_area"):
        tabel = haal(soort, sleutels)
        pq.write_table(tabel, os.path.join(doel, soort + ".parquet"))
        print(soort, tabel.num_rows)


if __name__ == "__main__":
    main()
