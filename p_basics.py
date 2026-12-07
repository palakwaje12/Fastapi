from pydantic import BaseModel, Field, EmailStr, field_validator
"""
pydantic fundamentals
pydantic is a data validation and settings management library for python, based on python type annotations"""
"""
step1:the problem 
a normal dictionary accepts anything.Nobody checks the data type of the values we are storing in the dictionary.
bad_student={
    "name":"",
    "age":"twenty",
    "marks":110,
    "email":"not an email"
}
#print(bad_student)   """

"""
step2:the solution i.e. BASEMODEL + TYPE HINTS   wht basemodel does is it checks the data type of the values we are 
storing in the dictionary and if it is not correct then it raises an error
we desc a student once and python checks every student agaoinst it"""
"""class Student(BaseModel):
    name:str
    age:int
    marks:int
s=Student(name="palak",age="20",marks=100) """     #it automates type conversion as well i.e. if we give age as string it will convert it to int automatically
#print(s.name,s.age,s.marks)


"""
step 3-FIELD() Rules
gt=greater than          lt=less than
ge=greater than equal to            le=less than equal to
class RuleStudent(BaseModel):
    name:str=Field(...,min_length=2,max_length=100)   #... means it is a required field
    age:int=Field(...,gt=0,lt=100)
    marks:int=Field(...,ge=0,le=100)   
    course:str="python"
    phone:str|None=None
    s=RuleStudent(name="palak",age=20,marks=100)
    print(s.name,s.age,s.marks,s.course,s.phone)"""

"""
step4-EMAIL VALIDATION
pydantic has a built in email validator which checks if the email is valid or not
class EmailStudent(BaseModel):
    name:str
    email:EmailStr
    s=EmailStudent(email="palak@example.com")
    #print(s.name,s.email)  """

"""
step 5:final student mode
1.field validator->our own custom validation rules"""
class Student(BaseModel):
    id:str=Field(...,min_length=2,max_length=100)
    name:str=Field(...,min_length=2,max_length=50)
    age:int=Field(...,gt=0,le=100)
    course:str=Field(...,min_length=2,max_length=100)
    marks:int=Field(...,ge=0,le=100)

#custom rule:name must contain only letters and spaces
    @field_validator("name")
    @classmethod
    def check_name(cls,value):
        if not value.replace(" ","").isalpha():
            raise ValueError("name must contain only letters and spaces")
        return value.title()  #title case i.e. first letter of each word is capital
    
s=Student(id="1",name="palak 1",age=20,course="python",marks=100)
print(s.id,s.name,s.age,s.course,s.marks)
import json
"""
step-7 check our real data(students.json) every student in our file willl go through the student model"""
with open("students.json","r") as file:
    raw=json.load(file)   #raw mein complete data aa rha 
for student_id, info in raw.items():
    s=Student(id=student_id,**info)  #**info means we are unpacking the dictionary and passing the key value pairs as arguments to the Student model
      #like name="aarav",surname="sharma",age=20,course="python",marks=100
      #in short dictionary is changed into assignment values
    print(s.id,s.name,s.age,s.course,s.marks)