from dataclasses import Field

from fastapi import FastAPI, HTTPException, Query,Path
import json

from pydantic import BaseModel, EmailStr, Field, computed_field, field_validator
from fastapi.middleware.cors import CORSMiddleware
#uvicorn main:app --reload
app=FastAPI()
#to run this app we hv to write uvicorn main:app --reload in the terminal nd new terminal open krke udhr streamlit run app.py
# Add CORS middleware - CORS-cross origin resource sharing
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, specify the exact origins
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# http methods
# get-cannot write only displays the msg
# post- can write and creates new data
# put - can update
# delete- can delete

@app.get('/')     #ENDPOINT-whtever written in inverted comma 'll be displayed on tht particular page
def greet():
    return{"hello world"}

@app.get('/hello')
def hello():
    return{"welcome to hello page"}

#helper function 1: load mtlb json se data leke ana dump mtlb json mein data daalna
def load_data():
    with open("student-data.json","r") as f:
        return json.load(f)

#helper function 2: save data
def save_data(data):
    with open("students.json","w") as file:
        json.dump(data,file,indent=4)  #indent=4 means keeps the file readable

@app.get('/student')
def student_data():
    return load_data()

#student_id=>path parameter
@app.get("/student/{students_id}")
def get_id(students_id:str):
    data=load_data()
    return data[students_id]

"""
amazon.in/s?k=sneakers+for+woman&s=price-asc-rank&crid=2NKLLARMAGM13&qid=1793699598&sprefix=sne%2Caps%2C314&ref=sr_st_price-asc-rank&ds=v1%3Awpdj%2FlNJx6BttEvU2L63RK
we hv sorted it in from low to high i.e. after ? our query starts and we hv given the parameter s=price-asc-rank which means sort by price in ascending order 
"""

#http://127.0.0.1:8000/sort?sort_by=age,grades&order=asc,desc
SORT_FIELDS=["grades","age"]
SORT_ORDER=["asc","desc"]
@app.get("/sort")
def sort_students(
    sort_by: str,
    order: str
):
    #if the given sort_by input does not belong to the SORT_FIELDS list then we will raise an exception
    if sort_by not in SORT_FIELDS:
        raise HTTPException(status_code=404, detail=f"Invalid sort field. Valid fields are: {', '.join(SORT_FIELDS)}")
    
    #if the given order input does not belong to the SORT_ORDER list then we will raise an exception
    if order not in SORT_ORDER:
        raise HTTPException(status_code=404, detail=f"Invalid sort order. Valid orders are: {', '.join(SORT_ORDER)}")

    data = load_data()
    student=[]
    for student_id, student_info in data.items():
        student_info["id"] = student_id
        student.append(student_info)
    #step2 -sort the list by asc/desc order
    reverse=(order=="asc")
    sorted_students=sorted(student,key=lambda s:s[sort_by],reverse=reverse)
    return sorted_students

"""
pagination
http://127.0.0.1:8000/pagination?page=1&limit=2
page->which page we want to see
limit->how many records we want to see in that page
start=(page-1)*limit
end=start+limit
"""
@app.get("/paginate")
def paginate_students(page:int=Query(1,ge=1,description="which page u want starting from 1?"),
                      limit:int=Query(2,ge=1,description="how many records u want to see in that page?")):
    data=load_data()
    student=[]
    for student_id, student_info in data.items():
        student_info["id"] = student_id
        student.append(student_info)
    start=(page-1)*limit
    end=start+limit
    return student[start:end]

"""
pydantic-we use it for validation"""

"""
request body->we use it when we want to send data to the server like a request need to be send in a structured manner
post->data comes in the body(a json object sent with the request)
when a function argument is a pydantic model then fastapi automatically converts the request body into a pydantic model object, nd if bad data then shows error 422"""
#iss class ka kaam h to validate all the inputs
class Student(BaseModel):
    id:str=Field(...,min_length=2,max_length=100)
    name:str=Field(...,min_length=2,max_length=50)
    age:int=Field(...,gt=0,le=100)
    course:str=Field(...,min_length=2,max_length=100)
    marks:int=Field(...,ge=0,le=100)

    #custom rule:name must contain only letters and spaces
#field validator is something which works on one specific thing
    @field_validator("name") #name=aarav sharma
    @classmethod
    def check_name(cls,value):
        if not value.replace(" ","").isalpha():
            raise ValueError("name must contain only letters and spaces")
        return value.title()  #title case i.e. first letter of each word is capital

#computed field kisi aur field se kisi aur field ko generate kregi
    @computed_field
    @property
    def grade(self)->str:
        if self.marks>=90:
            return "A+"
        elif self.marks>=80:
            return "A"
        elif self.marks>=70:
            return "B"
        elif self.marks>=60:
            return "C"
        else:
            return "F"

#post ka kaam h naya data create krna nd model dump mtlb pure cheej ko objects se remove krkr dictionary mein convert krna
@app.post('/create',status_code=201)    #status code 201 means data created successfully
def create_student(student:Student):     #object is student and Student is class
    data=load_data()    #so it'll work like object jayega class k paas thn all the i/p will be validated and thn field validator will run nd thn computed field
    
    if student.id in data:
        raise HTTPException(
            status_code=400,
            detail=f"student with id {student.id} already exists")     #dupicate id i.e.id already exits
    
    data[student.id]=student.model_dump(exclude={"id","grade"})  #model_dump() converts the object into dictionary
    save_data(data)
    return{"message":"student created successfully","student":student}

#now its time to update the data i.e. put method
class StudentUpdate(BaseModel):
    name   :str | None=Field(None, min_length=2,max_length=50)
    age    :int | None=Field(None,gt=0,lt=100)
    course :str | None=Field(None,max_length=100)
    marks  :int | None=Field(None,ge=0,le=100)

@app.put("/update/{student_id}")
def update_student(
    student_update:StudentUpdate,
    student_id:str=Path(..., description="id of the student",examples=["S001"])
):
    data=load_data()
    if student_id not in data:
        raise HTTPException(
            status_code=404,
            detail=f"student with id '{student_id}' not found"
        )

    #step 1: the student as it is right now
    existing=data[student_id]  #data["S001"]
    existing={
        "name": "aarav sharma",
        "age":20,
        "course":"python",
        "marks":92
    }

    #step 2: only the fields the client actually sent
    update=student_update.model_dump(exclude_unset=True)

    #step 3: copy the new value on the top of old one
    for key, value in update.items():
        existing[key]=value

    #step 4: check the final student again
    student=Student(id=student_id,**existing)

    data[student_id]=student.model_dump(exclude=["id","grade"])
    save_data(data)

    return{"message":"student updated successfully","studebt":student}

#now its time to delete data
@app.delete("/delete/{student_id}")
def delete_student(
    student_id:str=Path(...,description="id of the student",examples=["001"])
):
    data=load_data()
    if student_id not in data:
       raise HTTPException(
           status_code=404,
           detail=f"student with id '{student_id}' not found"
    )

    del data[student_id]
    save_data(data)

    return{"message":f"student '{student_id}' deleted successfully"}
#exclude unset-> means give me only the field the client has to change and not the one which are untouched
