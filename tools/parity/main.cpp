#include "render.h"
#include <cstdio>
int main(){
  FaceParams poses[] = {
    {0,0,0,0,0,0,0,0,0,0,0},
    {0,0,25,80,0,0,0,0,0,0,0},
    {0,0,75,0,85,80,0,0,0,0,0},
    {100,0,0,55,0,0,0,0,0,0,0},
    {30,30,0,-45,-90,0,0,0,0,0,0},
    {0,0,0,0,0,0,90,0,0,0,0},
    {25,25,0,-75,60,0,0,0,0,0,0},
    {95,95,65,45,0,0,0,0,0,0,8},
    {100,100,18,15,0,0,0,0,0,0,0},
    {0,0,30,40,20,10,0,40,-25,25,0},
    {0,0,30,40,20,10,0,-50,50,-30,0},
  };
  uint8_t buf[1024];
  for (int c=0;c<CHARACTER_COUNT;c++)
    for (unsigned p=0;p<sizeof(poses)/sizeof(poses[0]);p++){
      renderFace(buf, CHARACTERS[c], poses[p]);
      for(int i=0;i<1024;i++) printf("%02x", buf[i]);
      printf("\n");
    }
  return 0;
}
