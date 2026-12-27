function trendSeries(name, data, yAxisIndex, color) {
  return {
    name,
    data,
    type: "line",
    smooth: true,
    yAxisIndex,
    symbol: "circle",
    symbolSize: 5,
    itemStyle: { color },
    lineStyle: { width: 2, color },
    areaStyle: {
      opacity: 0.125,
      color: {
        type: "linear",
        x: 0,
        y: 0,
        x2: 0,
        y2: 1,
        colorStops: [
          { offset: 0, color },
          { offset: 1, color: "transparent" },
        ],
      },
    },
  };
}

export function buildTrendsChartOption(stats, styles) {
  const color = (name) => styles.getPropertyValue(name).trim();
  const text = color("--text-secondary");
  const muted = color("--text-disabled");
  const border = color("--border");
  const axisStyle = {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: text, fontSize: 10 },
    nameTextStyle: { color: text },
  };

  return {
    grid: { left: "3%", right: "4%", bottom: "3%", top: "3%", containLabel: true },
    xAxis: {
      ...axisStyle,
      type: "category",
      boundaryGap: false,
      data: stats.dates.map((date) => {
        const day = new Date(date);
        return `${day.getMonth() + 1}-${day.getDate()}`;
      }),
    },
    yAxis: [
      {
        ...axisStyle,
        type: "value",
        name: "项目数",
        position: "left",
        splitLine: { lineStyle: { color: border } },
      },
      {
        ...axisStyle,
        type: "value",
        name: "评分数",
        position: "right",
        splitLine: { show: false },
      },
    ],
    tooltip: {
      trigger: "axis",
      axisPointer: { lineStyle: { color: muted } },
      backgroundColor: color("--surface"),
      borderColor: border,
      borderWidth: 1,
      textStyle: { color: color("--text") },
      padding: [8, 12],
    },
    legend: {
      data: ["项目数", "评分数"],
      top: 10,
      textStyle: { color: text },
      inactiveColor: muted,
      inactiveBorderColor: muted,
    },
    series: [
      trendSeries("项目数", stats.projectTrend, 0, color("--link-primary")),
      trendSeries("评分数", stats.scoreTrend, 1, color("--success")),
    ],
  };
}
