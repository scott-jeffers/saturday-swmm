# Chapter 4: Pumps

SWMM treats pumps as links that have a pre-defined relationship between
flow rate *Q* and head *H* or some suitable surrogate. This relationship
is defined by a user-supplied Pump Curve. Table 2 depicts the five types
of pump curves that SWMM recognizes. Although not a requirement, a
pump's inlet node would typically be a storage node that represents a
pump station's wet well. An exception would be an inline booster pump
placed inside a force main line under dynamic wave analysis. A sixth
type of pump, called an Ideal pump, does not use a pump curve but
instead has its flow rate equal the inflow rate into its inlet node. It
must be the only outflow link from its inlet node and is used mainly for
preliminary design.

A single point on a Type1 or Type2 curve would typically represent an
operating point for a constant flow positive displacement pump.
Additional points might represent flow rates at different pump speeds or
contributions from additional constant speed pumps running in parallel.
The Type3 curve represents the characteristic curve of a centrifugal
pump operating at some fixed speed, where there is a continuous range of
flows available depending on the head required. The Type4 curve could be
a positive displacement pump with continuous speed control or a
centrifugal pump that lifts water to a more or less fixed elevation so
that the required head depends only on the water level at its inlet
node. A Type5 pump is a variable speed version of the Type3 pump. As the
pump's impeller speed varies relative to some nominal value, flow
changes in direct proportion while head changes in proportion to speed
squared.

Whenever a pump link is encountered in either the dynamic wave or
kinematic wave methods its new flow is found directly from its pump
curve using whatever values were last computed for nodal heads and
volumes.

For Type1 and Type 2 curves, the curve is searched in step-wise fashion
for the first point whose volume or depth exceeds the volume or depth at
the pump's inlet node. The pump's flow is the flow associated with that
point. For the Type3 and Type5 curves, the flow is determined by first
finding the pair of adjacent data points that bracket the difference in
head between the pump's outlet and inlet nodes and then interpolating a
flow between these points for the given head difference. A similar
lookup procedure is used for the Type4 curve except that water level at
the pump's inlet node is used instead of head difference. A pump's flow
is not allowed to be outside the minimum and maximum values defined by
its pump curve and is not allowed to be negative.

The Type5 pump curve is shifted depending on what relative speed setting
*ω* the pump is currently operating under, where a setting of 1.0
applies to the original user-supplied curve. Following the pump affinity
laws (Sanks et al., 1998), a point with head *H* and flow *Q* on the
original curve becomes $\omega^{2}H$ and $\omega Q$, respectively on the
speed-adjusted curve. For the other pump types only the flow value found
from the original curve is multiplied by the speed setting.

**Table 2. Pump curves recognized by SWMM**

| Type | Diagram | Description |
|------|---------|-------------|
| **Type1** | ![pump1.bmp](VolumeII-Addendum/media/media/image9.png) | Consists of a series of constant flow rates that apply over a corresponding series of volume intervals at the pump's inlet node. |
| **Type2** | ![pump2.bmp](VolumeII-Addendum/media/media/image10.png) | Similar to a Type1 pump except that the fixed flow rate levels vary over a set of depth intervals at the pump's inlet node. |
| **Type3** | ![pump3.bmp](VolumeII-Addendum/media/media/image11.png) | A centrifugal pump characteristic curve at some nominal impeller speed represented in a piecewise linear fashion. Flow is a function of the head difference between the inlet and outlet nodes. |
| **Type4** | ![pump4.bmp](VolumeII-Addendum/media/media/image12.png) | A variable speed in-line pump where flow varies continuously with inlet node depth. |
| **Type 5** | ![Pump5.bmp](VolumeII-Addendum/media/media/image13.png) | A variable speed version of the Type3 pump where the head v. flow curve shifts position depending on the pump's speed setting. |
 

Speed settings can be changed during a simulation by using control
rules. The setting can also be used to control pump operation based on
wet well level (e.g., set *ω* to 1 when the level is above a startup
depth and to 0 when below a shutoff depth). The adjusted pump flow is
checked to insure it does not cause the water level at the inlet node to
drop below 0 over the current time step. If the node is a storage node
then the pumping rate cannot exceed *Q<sub>max</sub>* where

$$Q_{\max} = Q_{in} + \frac{V_{N}}{\mathrm{\Delta}t}$$                 
(10)

and *Q<sub>in</sub>* is the most recently computed total inflow to the node,
*V<sub>N</sub>* is the node volume at the start of the time step, and *∆t* is the
current time step interval. If the inlet node is not a storage node and
dynamic wave analysis is being made, SWMM's normal head updating formula
(Equation 3-15a in Rossman (2017)) is used with the current pumping rate
to estimate what the inlet node head at the end of the time step would
be. If this head is below the node's invert elevation then the pumping
rate is set equal to the node's current inflow.

Some additional computational details regarding pumps are as follows:

1.  If the inlet node of a Type1 (flow v. volume) pump is not a storage
    node then it is assigned a virtual wet well whose volume varies
    linearly with depth up to the highest volume on the pump curve at
    full node depth. While the normal non-storage node methods are used
    to update the node's water level, the virtual wet well volume
    corresponding to the node's water level is used to determine the
    pumping rate. Equation 10 is also used to limit the pump flow to the
    maximum flow that the node can release.

2.  For dynamic wave modeling:

    a.  Pumps do not contribute any surface area to the node-link
        assemblies at their inlet and outlet nodes.

    b.  For Type3, Type4 and Type5 pump curves the
        $\frac{\partial Q}{\partial H}$ term used for evaluating a
        surcharged node is the negative of the slope of the line segment
        on which the pumping rate lies. For the other pump types it is
        zero since their line segments have zero slope.

    c.  No under-relaxation is applied to consecutive pump flows at Step
        3 of the iterative solution method described in Section 3.2.

3.  SWMM computes the power consumed in kilowatt-hours by each pump over
    each time step *∆t* as:

$$Kwh = 0.7457\left( H_{2} - H_{1} \right)\frac{Q\left( \frac{\mathrm{\Delta}t}{3600} \right)}{8.814}$$   
(11)

> where heads *H<sub>1</sub>* and *H<sub>2</sub>* are in feet, flow *Q* is in cfs, and
> time step *∆t* is in seconds. The pump's wire to water efficiency is
> not included in this calculation. The power consumption in each time
> period is totaled up and reported for each pump in SWMM's Pumping
> Summary Report. Also reported are the percent of time each pump is
> online and operates at either the lower or upper end of its pump
> curve.
