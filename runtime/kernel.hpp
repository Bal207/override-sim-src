// Virtual-time PROS kernel shared by the simulated devices. One task runs at a time, as on the V5.
#pragma once
#include <cstdint>
#include <string>
#include <vector>
namespace sim {
struct MotorIn { bool present=false; double deg=0, rpm=0, mA=0, torque=0, temp=25, mV=0, rated=200; };
struct MotorCfg { int gear=-1, units=0, brake=0; double offset=0; int32_t mALimit=2500, mVLimit=0;
  int mode=0; double value=0, vel=0, targetPos=0; int32_t targetVel=0; bool used=false; }; // mode: 0 coast 1 brake 2 hold 3 mV 4 rpm 5 deg
struct ImuIn { bool present=false; double rot=0,pitch=0,roll=0,g[3]{},a[3]{}; double offRot=0,offHead=0,offPitch=0,offRoll=0,offYaw=0; uint32_t calUntil=0; };
struct RotIn { bool present=false; double cdeg=0, vel=0, offset=0; bool rev=false; };
struct DistIn { bool present=false; int mm=9999, conf=0, size=0; double vel=0; };
struct GpsIn { bool present=false; double x=0,y=0,heading=0,err=0.01,pitch=0,roll=0,g[3]{},a[3]{}; double offX=0,offY=0; };
struct OptIn { bool present=false; double hue=0,sat=0,bright=0; int prox=0; double r=0,g=0,b=0,lit=0; int led=0; double integ=100; bool gesture=false; };
struct Blob { int kind=0,id=0,r=0,g=0,b=0; double x=0,y=0,w=0,h=0,tag[8]{}; }; // 0 colour patch, 1 object, 2 AprilTag; 0..1 of the picture
struct CamIn { bool present=false; int ai=0; std::vector<Blob> blobs; int zero=0, exposure=80, white=0, modes=7; };
struct State {
  uint32_t now=0; int mode=0; int axes[4]{}; uint32_t buttons=0; double battMv=12800, battPct=100;
  MotorIn min[23]; MotorCfg mcfg[23]; ImuIn imu[23]; RotIn rot[23]; DistIn dist[23]; GpsIn gps[23]; OptIn opt[23]; CamIn cam[23];
  double adi[23][9]{}; bool adiOut[23][9]{}, adiIn[23][9]{}; // [22] is the Brain, others are 3-Wire Expanders
  uint32_t pressSeen=0, releaseSeen=0, prev=0; std::string lcd[8], ctl[3]; bool lcdDirty=false;
};
State& st();
void sleep(uint32_t ms);
void busy();                                  // counts calls so loops without a delay still let time pass
void log(const std::string& s);
void warn_once(const std::string& s);
}
