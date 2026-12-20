"""Pool k6 latency samples over explicit half-open step ranges from load.js."""
import argparse
import collections
import csv
import math
import re


def percentile95(values):
    """Linearly interpolate the two enclosing observations like k6."""
    values.sort()
    rank = (len(values) - 1) * 0.95
    lo = math.floor(rank)
    return values[lo] + (values[math.ceil(rank)] - values[lo]) * (rank - lo)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", help="k6 --out csv=... with STEP_S configured")
    parser.add_argument("ranges", nargs="+", help="start:end in step numbers, e.g. 0:4 4:7")
    args = parser.parse_args()
    metrics = ("web_page_ms", "web_req_ms", "ssr_home_document", "login_total", "torznab_ms")
    samples = collections.defaultdict(list)
    with open(args.csv, newline="") as src:
        for row in csv.DictReader(src):
            name = row["metric_name"]
            if name not in metrics:
                continue
            step = re.search(r'(?:^|&)step=(\d+)(?:&|$)', row.get("extra_tags", ""))
            if step:
                samples[int(step[1]), name].append(float(row["metric_value"]))
    if not samples:
        parser.error("no step-tagged latency samples")
    for spec in args.ranges:
        if not re.fullmatch(r'\d+:\d+', spec):
            parser.error("expected a start:end step range")
        start, end = map(int, spec.split(":"))
        if start >= end or end > max(step for step, _ in samples) + 1:
            parser.error(f"empty or incomplete range {spec}")
        print(f"steps {spec}")
        for metric in metrics:
            values = [value for i in range(start, end) for value in samples.get((i, metric), ())]
            if values:
                print(f"  {metric:<20} n={len(values):>6}  p95={percentile95(values):>8.1f} ms")


if __name__ == "__main__":
    main()
